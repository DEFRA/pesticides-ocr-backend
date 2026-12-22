import Joi from 'joi'
import Boom from '@hapi/boom'

import { createLogger } from '#/common/helpers/logging/logger.js'
import { loggableError } from '#/common/helpers/loggable-error.js'
import { withErrorCode } from '#/common/helpers/error-code.js'
import { addSeconds } from '#/common/helpers/time.js'
import { registrationParamsSchema } from '#/common/helpers/registration-reference.js'
import {
  optionalJourneyId,
  requireJourneyId
} from '#/common/helpers/require-journey-id.js'
import { HTTP_ACCEPTED } from '#/common/constants/http-status.js'
import { MAX_EMAIL_LENGTH } from '#/common/constants/email.js'
import { config } from '#/config.js'
import {
  EMAIL_SEND_FAILED,
  RATE_LIMITED,
  REGISTRATION_ACCESS_DENIED,
  RESEND_COOLDOWN,
  SERVICE_NOT_CONFIGURED,
  TOKEN_ALREADY_USED,
  TOKEN_EXPIRED,
  TOKEN_INVALID,
  TOKEN_SUPERSEDED,
  VALIDATION_ERROR,
  VERIFICATION_FAILED
} from '#/common/constants/error-codes.js'
import { NotifySendError } from '#/services/notify/notify.js'
import { missingEmailVerificationSettings } from '#/services/email-verification/config-guard.js'
import { currentVerificationStatus } from '#/services/email-verification/current-status.js'
import { normalisedEmailSchema } from '#/services/email-verification/email-address.js'
import {
  hashLinkToken,
  isLinkTokenFormat
} from '#/services/email-verification/link-token.js'
import { LIMITS } from '#/services/email-verification/rate-limiter.js'
import { requestVerificationLink } from '#/services/email-verification/request-link.js'
import {
  recordAccessDenied,
  recordRestored,
  recordRestoreFailed,
  recordVerified,
  recordVerifyRejected,
  verifyLinkToken
} from '#/services/email-verification/verify-link.js'
import {
  STATUS,
  findByTokenHash,
  recordDeniedAttempt,
  restorePending
} from '#/services/email-verification/verification-records.js'
import { issueExternalAccessToken } from '#/services/external-user/access-token.js'
import { isEntitledToRegistration } from '#/services/external-user/entitlement.js'
import { createRegistrationAccessRepository } from '#/repositories/registration-access.js'

const logger = createLogger()

const MAX_PAYLOAD_BYTES = 1024

// Stored and compared trimmed and lower-cased. Unknown keys are rejected.
const payloadSchema = Joi.object({
  email: normalisedEmailSchema
    .max(MAX_EMAIL_LENGTH)
    .email({ tlds: false })
    .required()
})

// Anything but a 43-character base64url token is refused before the database
// is queried. `reference` is optional: present only when the applicant is
// verifying in order to come back to an existing registration (as opposed to
// completing a new submission) — see requirePermittedReference below.
const verifyPayloadSchema = Joi.object({
  token: Joi.string()
    .required()
    .custom((value, helpers) =>
      isLinkTokenFormat(value) ? value : helpers.error('any.invalid')
    ),
  reference: registrationParamsSchema.extract('reference').optional()
})

// The server-wide failAction logs the whole Joi error, whose details hold the
// submitted address or token, so log only which fields failed and how.
const validationSummary = (error) =>
  (error.details ?? []).map(({ path, type }) => ({
    field: path.join('.'),
    type
  }))

function failValidation(_request, _h, error) {
  logger.warn(
    { validation: validationSummary(error) },
    'Invalid email verification request'
  )
  throw withErrorCode(
    Boom.badRequest('Invalid request payload input'),
    VALIDATION_ERROR
  )
}

function failVerifyValidation(request, _h, error) {
  logger.warn(
    { validation: validationSummary(error) },
    'Invalid email verification link'
  )
  recordVerifyRejected({
    journeyId: optionalJourneyId(request),
    code: TOKEN_INVALID
  })
  throw withErrorCode(Boom.badRequest('Invalid link token'), TOKEN_INVALID)
}

function requireConfigured() {
  if (missingEmailVerificationSettings().length > 0) {
    throw withErrorCode(
      Boom.serverUnavailable('Email verification is not configured'),
      SERVICE_NOT_CONFIGURED
    )
  }
}

// The cooldown gets its own code so the frontend can say how long to wait.
// Every cap shares RATE_LIMITED, so the caller can't tell which one was hit.
function rateLimitedError({ limit, retryAfterSeconds }) {
  const error =
    limit === LIMITS.COOLDOWN
      ? withErrorCode(
          Boom.tooManyRequests(
            'Wait before requesting another verification email.'
          ),
          RESEND_COOLDOWN
        )
      : withErrorCode(
          Boom.tooManyRequests(
            'Too many verification emails have been requested. Try again later.'
          ),
          RATE_LIMITED
        )
  error.output.headers['Retry-After'] = String(retryAfterSeconds)
  return error
}

// Why a link didn't verify, as the status and code the frontend branches on.
// TOKEN_ALREADY_USED also says whether it was this journey's, so the browser
// that started the journey can carry on.
function verifyRejectedError({ code, sameJourney }) {
  switch (code) {
    case TOKEN_EXPIRED:
      return withErrorCode(Boom.resourceGone('Link has expired'), code)
    case TOKEN_SUPERSEDED:
      return withErrorCode(
        Boom.resourceGone('Link has been replaced by a newer one'),
        code
      )
    case TOKEN_ALREADY_USED: {
      const error = withErrorCode(
        Boom.conflict('Link has already been used'),
        code
      )
      error.output.payload.sameJourney = sameJourney
      return error
    }
    default:
      return withErrorCode(Boom.notFound('Link is not valid'), TOKEN_INVALID)
  }
}

const isoOrNull = (date) => date?.toISOString() ?? null

const denyAccess = () =>
  withErrorCode(
    Boom.forbidden('Not authorised to access this registration'),
    REGISTRATION_ACCESS_DENIED
  )

// Audits/counts a denied entitlement check and increments its link's denial
// counter, hard-invalidating the link once it reaches the configured cap
// (BE-816 follow-up: without this, one still-pending link could otherwise be
// tried against an unlimited number of references). The cap's effect is only
// visible on the applicant's *next* attempt with this link — the denial that
// reaches the cap still gets the normal generic 403, identical to every
// denial before it; only a subsequent attempt sees the now-superseded link
// rejected via the existing 409/410 path, with no new error code. A failure
// incrementing the counter is logged and never changes the response: the cap
// is a hardening measure, not a mechanism the request's success depends on.
async function recordDeniedAttemptAndMaybeSupersede(
  request,
  { token, email, journeyId }
) {
  recordAccessDenied({ journeyId, email })
  try {
    await recordDeniedAttempt(request.db, {
      tokenHash: hashLinkToken(token),
      now: new Date(),
      maxAttempts: config.get('externalUser.maxDeniedEntitlementAttempts')
    })
  } catch (error) {
    logger.error(
      loggableError(error),
      'Could not record denied entitlement attempt'
    )
  }
}

// Verifying the email proves control of the inbox; it does NOT by itself prove
// entitlement to this registration (completion ticket AC1). The verified email
// must match the registration's own primary contact email before any grant is
// created or token issued. A failed check returns the same generic denial
// whether the registration does not exist or simply isn't the applicant's.
//
// Reads the still-pending link record (without consuming it) to learn which
// email it was sent to. A link that is not live (used, expired, superseded,
// unknown) is left for verifyLinkToken to reject with its usual 409/410/404.
async function assertEntitledBeforeConsuming(request, { token, reference }) {
  let registration
  let pending
  try {
    const record = await findByTokenHash(request.db, hashLinkToken(token))
    pending =
      record?.status === STATUS.PENDING && record.expiresAt > new Date()
        ? record
        : null
    if (pending) {
      registration = await request.registrations.findByReference(reference)
    }
  } catch (error) {
    logger.error(loggableError(error), 'Email verification failed')
    throw withErrorCode(
      Boom.internal('Failed to verify email'),
      VERIFICATION_FAILED
    )
  }
  if (pending && !isEntitledToRegistration(registration, pending.email)) {
    await recordDeniedAttemptAndMaybeSupersede(request, {
      token,
      journeyId: pending.journeyId ?? optionalJourneyId(request),
      email: pending.email
    })
    throw denyAccess()
  }
}

// Re-checks entitlement against the current registration (it may have changed
// since the pre-check), then grants access and issues the token. The grant's
// expiry matches the token's TTL, and re-verifying renews (not duplicates) the
// existing grant, clearing any prior revocation — see registration-access.js.
async function grantAccessAndIssueToken(request, { token, reference, result }) {
  const registration = await request.registrations.findByReference(reference)
  if (!isEntitledToRegistration(registration, result.email)) {
    await recordDeniedAttemptAndMaybeSupersede(request, {
      token,
      journeyId: result.journeyId,
      email: result.email
    })
    throw denyAccess()
  }

  const accessRepository = createRegistrationAccessRepository({
    db: request.db
  })
  const grantedAt = new Date()
  await accessRepository.grant({
    subject: result.subject,
    reference,
    grantedAt,
    expiresAt: addSeconds(grantedAt, config.get('externalUser.tokenTtlSeconds'))
  })
  return issueExternalAccessToken({ subject: result.subject, reference })
}

async function restoreLinkSafely(request, token, result) {
  try {
    await restorePending(request.db, {
      tokenHash: hashLinkToken(token),
      verifiedAt: result.verifiedAt,
      now: new Date(),
      maxAttempts: config.get('externalUser.maxDeniedEntitlementAttempts')
    })
    recordRestored({ journeyId: result.journeyId, email: result.email })
  } catch (restoreError) {
    logger.error(
      loggableError(restoreError),
      'Could not restore link to pending'
    )
    recordRestoreFailed({ journeyId: result.journeyId, email: result.email })
  }
}

// POST /email-verifications: request or resend a magic link.
// POST /email-verifications/verify: use up a link.
// GET /email-verifications/current: the journey's latest link.
// No response carries an email address, token or record id.
//
// Public: the applicant journey has no bearer token. The signed journey token
// binds the request to a session instead, so the body only needs the address.
export const emailVerifications = [
  {
    method: 'POST',
    path: '/email-verifications',
    options: {
      payload: { maxBytes: MAX_PAYLOAD_BYTES },
      validate: {
        payload: payloadSchema,
        failAction: failValidation
      }
    },
    handler: async (request, h) => {
      requireConfigured()
      const journeyId = requireJourneyId(request)

      let result
      try {
        result = await requestVerificationLink(
          { client: request.server.mongoClient, db: request.db },
          { journeyId, email: request.payload.email }
        )
      } catch (error) {
        if (error instanceof NotifySendError) {
          logger.error(
            {
              notifyStatus: error.status,
              notifyCode: error.code,
              notifyErrors: error.errors
            },
            `Verification email not sent, returning 502: status=${error.status ?? 'none'} code=${error.code ?? 'none'}`
          )
          throw withErrorCode(
            Boom.badGateway('The verification email could not be sent'),
            EMAIL_SEND_FAILED
          )
        }
        logger.error(loggableError(error), 'Email verification request failed')
        throw Boom.internal('Failed to request email verification')
      }

      if (!result.sent) {
        throw rateLimitedError(result)
      }

      return h
        .response({
          expiresAt: result.expiresAt.toISOString(),
          resendAvailableAt: result.resendAvailableAt.toISOString()
        })
        .code(HTTP_ACCEPTED)
    }
  },
  {
    method: 'POST',
    path: '/email-verifications/verify',
    options: {
      payload: { maxBytes: MAX_PAYLOAD_BYTES },
      validate: {
        payload: verifyPayloadSchema,
        failAction: failVerifyValidation
      }
    },
    handler: async (request, h) => {
      const { token, reference } = request.payload

      // With a reference, access is checked BEFORE the one-time link is
      // consumed, so a mistyped or unentitled reference never burns it.
      if (reference) {
        await assertEntitledBeforeConsuming(request, { token, reference })
      }

      let result
      try {
        result = await verifyLinkToken(request.db, {
          token,
          journeyId: optionalJourneyId(request)
        })
      } catch (error) {
        logger.error(loggableError(error), 'Email verification failed')
        throw withErrorCode(
          Boom.internal('Failed to verify email'),
          VERIFICATION_FAILED
        )
      }

      if (!result.verified) {
        throw verifyRejectedError(result)
      }

      // Without a reference there's nothing left to fail, so the
      // verification is final and recorded immediately. With a reference,
      // recording waits until access is actually granted below: the token
      // being consumed here is not yet a final outcome, since a failed grant
      // restores it to pending for a retry — recording now would double-count
      // one real success as two (see verify-link.js).
      if (!reference) {
        recordVerified({
          journeyId: result.journeyId,
          email: result.email,
          sameJourney: result.sameJourney
        })
      }

      // Only when the applicant is verifying to come back to an existing
      // registration (reference supplied) is access granted and a token
      // issued — a brand-new submission still gets no session/token
      // (unchanged behaviour, see magic-link-api-design.md §1).
      let externalAccessToken
      if (reference) {
        try {
          externalAccessToken = await grantAccessAndIssueToken(request, {
            token,
            reference,
            result
          })
          recordVerified({
            journeyId: result.journeyId,
            email: result.email,
            sameJourney: result.sameJourney
          })
        } catch (error) {
          // Anything failing after the link was consumed (a lost race on the
          // registration's email, a database or signing error) must not leave
          // the applicant with a spent link and no access: put it back to
          // pending so a retry works until it expires.
          await restoreLinkSafely(request, token, result)
          throw error
        }
      }

      return h.response({
        outcome: 'VERIFIED',
        sameJourney: result.sameJourney,
        ...(externalAccessToken && { externalAccessToken })
      })
    }
  },
  {
    method: 'GET',
    path: '/email-verifications/current',
    handler: async (request, h) => {
      const journeyId = requireJourneyId(request)

      let current
      try {
        current = await currentVerificationStatus(request.db, { journeyId })
      } catch (error) {
        logger.error(error, 'Email verification status failed')
        throw Boom.internal('Failed to read email verification status')
      }

      return h.response({
        status: current.status,
        expiresAt: isoOrNull(current.expiresAt),
        verifiedAt: isoOrNull(current.verifiedAt),
        resendAvailableAt: isoOrNull(current.resendAvailableAt)
      })
    }
  }
]
