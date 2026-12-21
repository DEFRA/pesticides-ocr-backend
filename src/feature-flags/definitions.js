// The single registry of feature flags. This is the ONLY place a flag is declared: config.js derives its Convict schema (and env var) from this list,
// the feature-flags plugin uses it to gate routes, and GET /feature-flags publishes the resolved values so the frontend can gate its own pages.
//
// To add a flag:
//   1. add a name to FEATURE_FLAGS (camelCase; the env var is derived from it, e.g. registerSearch -> FEATURE_FLAG_REGISTER_SEARCH);
//   2. add its definition below (`description` naming the routes and pages it gates; it is off by default unless a tier opts in);
//   3. gate code with it (withFeatureFlag for routes, or `request.featureFlags.isEnabled(...)`) and turn it on per tier via env.
// Remove the flag (and its gating) once the feature is fully released.
//
// On the environments in ALL_FEATURES_ON_ENVIRONMENTS every flag defaults to on, so the whole service can be exercised there: the CDP dev tier, and local
// development (`npm run dev`, tests), where ENVIRONMENT is unset and defaults to 'local'. CDP always sets ENVIRONMENT, so no deployed tier is 'local'. An
// explicit FEATURE_FLAG_<NAME>=false still turns a flag off.
//
// The frontend reads these values via GET /feature-flags and declares the names it uses in pesticides-ocr-frontend src/server/common/constants/feature-flags.js.
// Renaming or removing a flag here turns it off in the frontend (it logs a warning), so change both services together.
export const FEATURE_FLAGS = Object.freeze({
  ADDRESS_SERVICE: 'addressService',
  ADMIN_DASHBOARD: 'adminDashboard',
  EMAIL_VERIFICATION: 'emailVerification',
  FEEDBACK: 'feedback',
  JOURNEY_METRICS_EVENTS: 'journeyMetricsEvents',
  REGISTER_EXPORT: 'registerExport',
  REGISTER_SEARCH: 'registerSearch',
  REGISTRATION_DELETE: 'registrationDelete',
  REGISTRATION_HISTORY: 'registrationHistory',
  REGISTRATION_JOURNEY: 'registrationJourney',
  REGISTRATION_UPDATE: 'registrationUpdate',
  SERVICE_METRICS: 'serviceMetrics'
})

// Must match ALL_FEATURES_ON_ENVIRONMENTS in pesticides-ocr-frontend
// src/server/common/constants/feature-flags.js.
export const ALL_FEATURES_ON_ENVIRONMENTS = Object.freeze(['local', 'dev'])

// Each flag gates one feature end to end: the routes listed here in this
// service, and the matching pages in the frontend ("Frontend:" below; "none"
// means the frontend has no page for it yet). Routes are gated with
// withFeatureFlag (see src/plugins/router.js and the route modules).
const definition = (description) => ({ description, default: false })

export const FEATURE_FLAG_DEFINITIONS = Object.freeze({
  [FEATURE_FLAGS.ADDRESS_SERVICE]: definition(
    'Address search by postcode through the address service. Backend: GET /addresses. Frontend: the postcode search for the business and storage addresses, which finds no addresses and offers manual entry while it is off.'
  ),
  [FEATURE_FLAGS.ADMIN_DASHBOARD]: definition(
    'Case-officer dashboard landing page. Backend: none. Frontend: /dashboard (also the post-sign-in landing page).'
  ),
  [FEATURE_FLAGS.EMAIL_VERIFICATION]: definition(
    'Contact email verification. Backend: /email-verifications, /email-verifications/verify and /email-verifications/current. Frontend: /verify-email.'
  ),
  [FEATURE_FLAGS.FEEDBACK]: definition(
    'Service feedback. Backend: POST /metrics/feedback-starts and /metrics/feedback-returns. Frontend: /feedback and /feedback/thank-you, and links to them.'
  ),
  [FEATURE_FLAGS.JOURNEY_METRICS_EVENTS]: definition(
    'Journey metrics beacons. Backend: POST /metrics/journey-starts and POST /metrics/journey-not-eligible. Frontend: no pages; the /start and /not-eligible pages skip their beacons.'
  ),
  [FEATURE_FLAGS.REGISTER_EXPORT]: definition(
    'Case-officer CSV export of the register. Backend: GET /export. Frontend: /search/export and its link.'
  ),
  [FEATURE_FLAGS.REGISTER_SEARCH]: definition(
    'Case-officer register search and registration lookup. Backend: GET /search and GET /registrations/{reference} (also served by registrationUpdate). Frontend: /search and its dashboard link.'
  ),
  [FEATURE_FLAGS.REGISTRATION_DELETE]: definition(
    'Deleting a registration. Backend: DELETE /registrations/{reference}. Frontend: none.'
  ),
  [FEATURE_FLAGS.REGISTRATION_HISTORY]: definition(
    'Registration change history. Backend: GET /registrations/{reference}/history. Frontend: none.'
  ),
  [FEATURE_FLAGS.REGISTRATION_JOURNEY]: definition(
    'Applicant registration journey. Backend: POST /register. Frontend: /start through /check-answers and /confirmation, plus /not-eligible.'
  ),
  [FEATURE_FLAGS.REGISTRATION_UPDATE]: definition(
    'Updating a submitted registration. Backend: PATCH /registrations/{reference}, and GET /registrations/{reference} (also served by registerSearch). Frontend: /update. Applicants also need emailVerification on, as verifying their email is how they get access; without it only case officers can update (warned at start-up).'
  ),
  [FEATURE_FLAGS.SERVICE_METRICS]: definition(
    'Service metrics reports. Backend: GET /metrics/registrations, /metrics/journey-starts, /metrics/journey-not-eligible and /metrics/journeys. Frontend: /dashboard/metrics and its dashboard link.'
  )
})
