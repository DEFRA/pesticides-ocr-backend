import { health } from '#/routes/health.js'
import { search } from '#/routes/search/search.js'
import { register } from '#/routes/registration/registration.js'
import { deleteRegistration } from '#/routes/registration/delete-registration.js'
import { registrationHistory } from '#/routes/registration/history.js'
import { whoami } from '#/routes/whoami/whoami.js'
import { exportRegistrations } from '#/routes/export/index.js'
import { metricsRegistrations } from '#/routes/metrics/registrations.js'
import { metricsJourneyStarts } from '#/routes/metrics/journey-starts.js'
import { metricsJourneyStartEvents } from '#/routes/metrics/journey-start-events.js'
import { metricsJourneyNotEligible } from '#/routes/metrics/journey-not-eligible.js'
import { metricsJourneyNotEligibleEvents } from '#/routes/metrics/journey-not-eligible-events.js'
import { metricsJourneys } from '#/routes/metrics/journeys/index.js'
import { metricsFeedbackEvents } from '#/routes/metrics/feedback-events.js'
import { emailVerifications } from '#/routes/email-verification/email-verifications.js'
import { addresses } from '#/routes/addresses/addresses.js'
import { getFeatureFlags } from '#/routes/feature-flags/feature-flags.js'
import { FEATURE_FLAGS } from '#/feature-flags/definitions.js'
import { withFeatureFlag } from '#/feature-flags/with-feature-flag.js'
import { warnIfJourneyTokenUnset } from '#/routes/metrics/helpers/journey-token-guard.js'
import {
  warnIfEmailVerificationUnconfigured,
  warnIfRegistrationGateDisabled,
  warnIfRegistrationUpdateWithoutEmailVerification
} from '#/services/email-verification/config-guard.js'

export const router = {
  plugin: {
    name: 'router',
    // Routes rely on feature-flag gating; without the plugin they'd fail open.
    dependencies: ['feature-flags'],
    register: (server, _options) => {
      warnIfJourneyTokenUnset(server)
      warnIfEmailVerificationUnconfigured(server)
      warnIfRegistrationGateDisabled(server)
      warnIfRegistrationUpdateWithoutEmailVerification(server)
      // Every feature route is gated by its flag; a disabled feature answers 404.
      // registration.js gates its routes individually, as it mixes features.
      // Ungated: health, whoami and the feature flags themselves.
      server.route(
        [health]
          .concat(register)
          .concat(
            withFeatureFlag(
              FEATURE_FLAGS.REGISTRATION_DELETE,
              deleteRegistration
            )
          )
          .concat(
            withFeatureFlag(
              FEATURE_FLAGS.REGISTRATION_HISTORY,
              registrationHistory
            )
          )
          .concat(withFeatureFlag(FEATURE_FLAGS.REGISTER_SEARCH, search))
          .concat([whoami])
          .concat(
            withFeatureFlag(FEATURE_FLAGS.REGISTER_EXPORT, exportRegistrations)
          )
          .concat(
            withFeatureFlag(FEATURE_FLAGS.SERVICE_METRICS, [
              ...metricsRegistrations,
              ...metricsJourneyStarts,
              ...metricsJourneyNotEligible,
              ...metricsJourneys
            ])
          )
          .concat(
            withFeatureFlag(FEATURE_FLAGS.JOURNEY_METRICS_EVENTS, [
              ...metricsJourneyStartEvents,
              ...metricsJourneyNotEligibleEvents
            ])
          )
          .concat(
            withFeatureFlag(FEATURE_FLAGS.FEEDBACK, metricsFeedbackEvents)
          )
          .concat(
            withFeatureFlag(
              FEATURE_FLAGS.EMAIL_VERIFICATION,
              emailVerifications
            )
          )
          .concat(withFeatureFlag(FEATURE_FLAGS.ADDRESS_SERVICE, addresses))
          .concat([getFeatureFlags])
      )
    }
  }
}
