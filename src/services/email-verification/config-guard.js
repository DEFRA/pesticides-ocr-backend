import { config } from '#/config.js'
import { FEATURE_FLAGS } from '#/feature-flags/definitions.js'

const EMAIL_VERIFICATION_WARN_TAGS = ['email-verification', 'warn']

// Settings email verification can't work without, by env var name. Each
// defaults to empty so no environment-specific value lives in code; a request
// on a tier missing any of them is refused rather than half-working.
const REQUIRED_SETTINGS = [
  ['journeyToken.secret', 'JOURNEY_TOKEN_SECRET'],
  ['emailVerification.hashSecret', 'EMAIL_VERIFICATION_HASH_SECRET'],
  ['emailVerification.linkBaseUrl', 'EMAIL_VERIFICATION_LINK_BASE_URL'],
  ['notify.apiKey', 'NOTIFY_API_KEY'],
  [
    'notify.templates.emailVerificationLink',
    'NOTIFY_TEMPLATE_EMAIL_VERIFICATION_LINK'
  ]
]

export function missingEmailVerificationSettings() {
  return REQUIRED_SETTINGS.filter(([key]) => !config.get(key)).map(
    ([, envName]) => envName
  )
}

// Warn at boot, once per missing setting, so a deployed tier that can't verify
// emails is noticed before an applicant hits it. Names only, never values.
export function warnIfEmailVerificationUnconfigured(server) {
  if (config.get('cdpEnvironment') === 'local') {
    return
  }

  for (const envName of missingEmailVerificationSettings()) {
    server.log(
      EMAIL_VERIFICATION_WARN_TAGS,
      `${envName} is not configured — email verification requests will be refused`
    )
  }
}

export function warnIfRegistrationGateDisabled(server) {
  if (config.get('cdpEnvironment') === 'local') {
    return
  }

  if (!config.get('emailVerification.requiredForRegistration')) {
    server.log(
      EMAIL_VERIFICATION_WARN_TAGS,
      'EMAIL_VERIFICATION_REQUIRED_FOR_REGISTRATION is false — POST /register accepts unverified email addresses'
    )
    return
  }

  if (!server.featureFlags.isEnabled(FEATURE_FLAGS.EMAIL_VERIFICATION)) {
    server.log(
      EMAIL_VERIFICATION_WARN_TAGS,
      'FEATURE_FLAG_EMAIL_VERIFICATION is off — POST /register accepts unverified email addresses'
    )
  }
}

// Applicants only get an external-access token by verifying their email
// (POST /email-verifications/verify), so with emailVerification off the
// applicant update journey can't load or PATCH a registration. Case officers
// (Entra) are unaffected, so this warns rather than failing start-up.
export function warnIfRegistrationUpdateWithoutEmailVerification(server) {
  if (
    server.featureFlags.isEnabled(FEATURE_FLAGS.REGISTRATION_UPDATE) &&
    !server.featureFlags.isEnabled(FEATURE_FLAGS.EMAIL_VERIFICATION)
  ) {
    server.log(
      ['feature-flags', 'warn'],
      'FEATURE_FLAG_REGISTRATION_UPDATE is on but FEATURE_FLAG_EMAIL_VERIFICATION is off — applicants cannot verify, so only case officers can update registrations'
    )
  }
}
