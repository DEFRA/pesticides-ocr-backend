import {
  EMAIL_VERIFICATIONS_COLLECTION,
  EMAIL_VERIFICATION_RATE_LIMITS_COLLECTION
} from '#/common/constants/collections.js'
import { VERIFICATION_STATUS } from '#/common/constants/email-verification.js'
import { addSeconds } from '#/common/helpers/time.js'
import { withTransaction } from '#/repositories/mongo-transaction.js'

// Re-exported for existing imports; the canonical definition lives in
// common/constants/email-verification.js.
export const STATUS = VERIFICATION_STATUS

const records = (db) => db.collection(EMAIL_VERIFICATIONS_COLLECTION)

// Field path used in aggregation-pipeline updates below (recordDeniedAttempt,
// restorePending) — named once so Sonar doesn't flag the literal repeating.
const DENIED_ATTEMPTS_FIELD = '$deniedAttempts'

// A new link starts as `sending`, which verify ignores, so it can't be used
// until the email has gone. If the send fails the record is deleted; if the
// process dies first, the TTL index purges it.
export async function insertSendingRecord(
  db,
  { journeyId, email, tokenHash, now, settings }
) {
  const expiresAt = addSeconds(now, settings.linkTtlSeconds)
  const { insertedId } = await records(db).insertOne({
    journeyId,
    email,
    tokenHash,
    status: STATUS.SENDING,
    createdAt: now,
    expiresAt,
    verifiedAt: null,
    supersededAt: null,
    consumedAt: null,
    deniedAttempts: 0,
    purgeAt: addSeconds(now, settings.recordRetentionSeconds)
  })
  return { _id: insertedId, expiresAt }
}

export function deleteSendingRecord(db, _id) {
  return records(db).deleteOne({ _id, status: STATUS.SENDING })
}

// Once the email has gone, supersede the journey's other pending links and make
// this one pending, together. Under snapshot isolation two activations for the
// same journey would each miss the other's new link, so both first write the
// journey's activation marker: the second then conflicts, and the driver
// retries it after the first commits. At most one link is ever live.
export function activateRecord({ client, db }, { _id, journeyId, now }) {
  return withTransaction(client, async (session) => {
    await db.collection(EMAIL_VERIFICATION_RATE_LIMITS_COLLECTION).updateOne(
      { _id: `activation:${journeyId}` },
      // Only needed for this transaction; the TTL index clears it.
      { $set: { windowEndsAt: now } },
      { upsert: true, session }
    )

    await records(db).updateMany(
      { journeyId, status: STATUS.PENDING, _id: { $ne: _id } },
      { $set: { status: STATUS.SUPERSEDED, supersededAt: now } },
      { session }
    )

    const { modifiedCount } = await records(db).updateOne(
      { _id, status: STATUS.SENDING },
      { $set: { status: STATUS.PENDING } },
      { session }
    )
    if (modifiedCount !== 1) {
      throw new Error('Verification record is no longer sending')
    }
  })
}

// Uses up a link in one atomic update, so of any number of concurrent attempts
// exactly one succeeds. Resolves to the verified record, or null if the link
// is unknown, not yet sent, expired, superseded or already used.
export function markVerified(db, { tokenHash, now }) {
  return records(db).findOneAndUpdate(
    { tokenHash, status: STATUS.PENDING, expiresAt: { $gt: now } },
    { $set: { status: STATUS.VERIFIED, verifiedAt: now } },
    { returnDocument: 'after' }
  )
}

// Undoes markVerified for a link whose access grant then failed, so the
// applicant can retry with the same link until it expires. Matches the exact
// verifiedAt this attempt set, so it can never reopen a link some other
// request verified. If the link's denial cap (see recordDeniedAttempt below)
// was already reached by a pre-check denial before this consumption — the
// re-check in grantAccessAndIssueToken denies, then this restores — the link
// is superseded instead of reopened: the cap must still win even though the
// denial that reached it happened before the restore, not after.
//
// maxAttempts is required: the cap is a security control, so a missing or
// invalid value throws rather than silently reopening the link unconditioned
// (fail closed, not fail open).
export function restorePending(
  db,
  { tokenHash, verifiedAt, now, maxAttempts }
) {
  if (!Number.isInteger(maxAttempts) || maxAttempts <= 0) {
    throw new TypeError(
      'restorePending requires a positive integer maxAttempts'
    )
  }

  const capReached = { $gte: [DENIED_ATTEMPTS_FIELD, maxAttempts] }
  return records(db).updateOne(
    { tokenHash, status: STATUS.VERIFIED, verifiedAt },
    [
      {
        $set: {
          status: {
            $cond: [capReached, STATUS.SUPERSEDED, STATUS.PENDING]
          },
          verifiedAt: null,
          supersededAt: { $cond: [capReached, now, '$supersededAt'] }
        }
      }
    ]
  )
}

export function findByTokenHash(db, tokenHash) {
  return records(db).findOne({ tokenHash })
}

// Records one denied entitlement check against this link (BE-816 follow-up:
// a mistyped or unentitled reference does not consume the link, so without
// this nothing stops the same link being tried against an unlimited number
// of references). Increments the link's denial counter regardless of its
// current status (the pre-check denies while still `pending`; the re-check
// in grantAccessAndIssueToken denies after the link has already been
// consumed to `verified`, ahead of the restore that follows) and, once it
// reaches `maxAttempts`, hard-invalidates a still-`pending` link in the same
// update by superseding it — no reset, no temporary cooldown. A link that is
// `verified` when the cap is reached is left as-is here: the cap is applied
// when it is restored instead (see restorePending above), so the two denial
// sites share one outcome regardless of ordering. A link that has moved on
// for any other reason (expired, already superseded, unknown) is left
// untouched.
export function recordDeniedAttempt(db, { tokenHash, now, maxAttempts }) {
  const pendingAndCapReached = {
    $and: [
      { $eq: ['$status', STATUS.PENDING] },
      { $gte: [DENIED_ATTEMPTS_FIELD, maxAttempts] }
    ]
  }
  return records(db).findOneAndUpdate(
    { tokenHash, status: { $in: [STATUS.PENDING, STATUS.VERIFIED] } },
    [
      {
        $set: {
          deniedAttempts: {
            $add: [{ $ifNull: [DENIED_ATTEMPTS_FIELD, 0] }, 1]
          }
        }
      },
      {
        $set: {
          status: {
            $cond: [pendingAndCapReached, STATUS.SUPERSEDED, '$status']
          },
          supersededAt: {
            $cond: [pendingAndCapReached, now, '$supersededAt']
          }
        }
      }
    ],
    { returnDocument: 'after' }
  )
}

// The journey's most recent link that was actually sent. A `sending` record is
// skipped: until its email has gone, the earlier link is still the live one.
export function findLatestRecord(db, journeyId) {
  return records(db).findOne(
    { journeyId, status: { $ne: STATUS.SENDING } },
    { sort: { createdAt: -1 } }
  )
}

// The journey's latest verification of `email` made after `since` that has not
// yet been used to register, or null.
export function findRecentVerification(db, { journeyId, email, since }) {
  return records(db).findOne(
    {
      journeyId,
      email,
      status: STATUS.VERIFIED,
      verifiedAt: { $gt: since },
      consumedAt: null
    },
    { sort: { createdAt: -1 } }
  )
}

// Spends the journey's unused verifications of `email` on a registration.
// Single-use holds per journey, not per record: the latest one is claimed in
// one atomic update, so of any number of concurrent submissions exactly one
// gets it, and the journey's other unused verifications of that address (e.g.
// from "send again") are spent with it so none can register a second
// submission. Resolves to the claimed record, or null if there is none.
export async function consumeRecentVerification(
  db,
  { journeyId, email, since, now }
) {
  const unused = {
    journeyId,
    email,
    status: STATUS.VERIFIED,
    verifiedAt: { $gt: since },
    consumedAt: null
  }
  const claimed = await records(db).findOneAndUpdate(
    unused,
    { $set: { consumedAt: now } },
    { sort: { createdAt: -1 }, returnDocument: 'after' }
  )
  if (claimed) {
    await records(db).updateMany(unused, { $set: { consumedAt: now } })
  }
  return claimed
}

// Undoes consumeRecentVerification when the registration then failed to save,
// so the applicant can resubmit without verifying again. Restores every record
// the attempt spent, matching the exact consumedAt it set, so it can never
// reopen one a later request spent.
export function releaseConsumedVerification(
  db,
  { journeyId, email, consumedAt }
) {
  return records(db).updateMany(
    { journeyId, email, consumedAt },
    { $set: { consumedAt: null } }
  )
}
