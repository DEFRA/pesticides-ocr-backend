import { config } from '#/config.js'
import { createLogger } from '#/common/helpers/logging/logger.js'
import { MS_PER_SECOND } from '#/common/helpers/time.js'
import { REGISTRATION_EMAIL_NOT_VERIFIED } from '#/common/constants/audit-events.js'
import { auditEmailVerification } from '#/services/email-verification/audit.js'
import { normaliseEmail } from '#/services/email-verification/email-address.js'
import {
  METRICS,
  countEmailVerification
} from '#/services/email-verification/metrics.js'
import { consumeRecentVerification } from '#/services/email-verification/verification-records.js'

const logger = createLogger()

// Spends the verification of `email` for this journey, made within the verified
// TTL, on a registration. A verification is single-use: once spent it cannot
// register another submission, so it is released (see
// releaseConsumedVerification) if the save then fails. A changed address, one
// verified on another journey, a stale verification and one already spent all
// have no match. Resolves to the spent record, or null on a refusal, which is
// logged by journey only, audited and counted.
export async function consumeVerifiedEmailForJourney(db, { journeyId, email }) {
  const normalised = normaliseEmail(email)
  const verifiedTtlSeconds = config.get('emailVerification.verifiedTtlSeconds')
  const now = new Date()
  const since = new Date(now.getTime() - verifiedTtlSeconds * MS_PER_SECOND)

  const verification = await consumeRecentVerification(db, {
    journeyId,
    email: normalised,
    since,
    now
  })
  if (verification) {
    return verification
  }

  logger.info({ journeyId }, 'Registration refused: email not verified')
  auditEmailVerification(REGISTRATION_EMAIL_NOT_VERIFIED, {
    journeyId,
    email: normalised
  })
  countEmailVerification(METRICS.REGISTRATION_NOT_VERIFIED)
  return null
}
