import convict from 'convict'

import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#/common/helpers/convict/validate-mongo-uri.js'
import { convictValidateReferencePrefix } from '#/common/helpers/convict/validate-reference-prefix.js'
import { convictValidatePositiveInt } from '#/common/helpers/convict/validate-positive-int.js'
import { convictValidateStrictBoolean } from '#/common/helpers/convict/validate-strict-boolean.js'
import { validateEmailVerificationConfig } from '#/common/helpers/convict/validate-email-verification.js'
import { JOURNEY_TOKEN_HEADER } from '#/common/constants/journey-token.js'
import {
  ALL_FEATURES_ON_ENVIRONMENTS,
  FEATURE_FLAG_DEFINITIONS
} from '#/feature-flags/definitions.js'
import { buildFeatureFlagsConfigSchema } from '#/feature-flags/config-schema.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormat(convictValidateReferencePrefix)
convict.addFormat(convictValidatePositiveInt)
convict.addFormat(convictValidateStrictBoolean)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'
const isDevelopment = process.env.NODE_ENV === 'development'

// Auth mode keys off the CDP tier (the `ENVIRONMENT` var, same signal the
// `cdpEnvironment` setting below reads), not NODE_ENV, so a deployed tier can
// never silently fall back to the unverified mock auth path.
const isLocalTier = (process.env.ENVIRONMENT ?? 'local') === 'local'
const allFeaturesOn = ALL_FEATURES_ON_ENVIRONMENTS.includes(
  process.env.ENVIRONMENT ?? 'local'
)

const notifyKeyMode = process.env.NOTIFY_KEY_MODE ?? 'test'
const localNotifyApiKey =
  {
    team: process.env.NOTIFY_TEAM_API_KEY,
    test: process.env.NOTIFY_TEST_API_KEY
  }[notifyKeyMode] ?? ''

const POSITIVE_INT = 'positive-int'
convict.addFormats(convictFormatWithValidator)

export const config = convict({
  isDevelopment: {
    doc: 'Whether the app is running in development mode, derived from NODE_ENV',
    format: Boolean,
    default: isDevelopment
  },
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'pesticides-ocr-backend'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? [
            'req.headers.authorization',
            'req.headers.cookie',
            `req.headers["${JOURNEY_TOKEN_HEADER}"]`,
            'req.body.token',
            'req.body.email',
            'res.headers'
          ]
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017/?directConnection=true',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'pesticides-ocr-backend',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  awsRegion: {
    doc: 'Region for AWS SDK clients',
    format: String,
    default: 'eu-west-2',
    env: 'AWS_REGION'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  referencePrefix: {
    doc: 'Prefix used when generating registration reference numbers (e.g. PPP produces PPP-XXX-XXX). Upper-case letters and digits only, the alphabet /search validates references against.',
    format: 'reference-prefix',
    default: 'PPP',
    env: 'REFERENCE_PREFIX'
  },
  search: {
    maxPageSize: {
      doc: 'Largest pageSize one GET /search request may ask for; a larger value is a 400. Must be at least 1. The default pageSize (10) is lowered to this when the cap is smaller.',
      format: POSITIVE_INT,
      default: 100,
      env: 'SEARCH_MAX_PAGE_SIZE'
    }
  },
  export: {
    maxRows: {
      doc: 'Most registrations one GET /export may return. The export is built in memory, so this bounds the memory one request can take; a larger match is refused (asking the caller to narrow the search) rather than truncated. Must be at least 1: there is no "unlimited" or "disabled" value.',
      format: POSITIVE_INT,
      default: 10000,
      env: 'EXPORT_MAX_ROWS'
    }
  },
  notify: {
    keyMode: {
      doc: 'Which local Notify key to use: team sends real email to the guestlist, test sends none. Ignored when NOTIFY_API_KEY is set.',
      format: ['team', 'test'],
      default: notifyKeyMode,
      env: 'NOTIFY_KEY_MODE'
    },
    apiKey: {
      doc: 'Gov.UK Notify API key. Injected as a pipeline secret in deployed environments, resolved from NOTIFY_KEY_MODE locally.',
      format: String,
      default: localNotifyApiKey,
      sensitive: true,
      env: 'NOTIFY_API_KEY'
    },
    templates: {
      submissionConfirmation: {
        doc: 'Notify template ID for the submission confirmation email',
        format: String,
        default: '',
        env: 'NOTIFY_TEMPLATE_SUBMISSION_CONFIRMATION'
      },
      emailVerificationLink: {
        doc: 'Notify template ID for the email verification (magic link) email. Set per environment. Empty = verification requests are refused (503).',
        format: String,
        default: '',
        env: 'NOTIFY_TEMPLATE_EMAIL_VERIFICATION_LINK'
      }
    }
  },
  // Magic-link email verification. The rate limits and verifiedTtlSeconds are
  // interim values, to be confirmed with the team.
  emailVerification: {
    linkTtlSeconds: {
      doc: 'How long a magic link works after it is sent, in seconds.',
      format: POSITIVE_INT,
      default: 900,
      env: 'EMAIL_VERIFICATION_LINK_TTL_SECONDS'
    },
    verifiedTtlSeconds: {
      doc: 'How long a verified email address counts towards POST /register, in seconds. Matches the frontend session TTL.',
      format: POSITIVE_INT,
      default: 14400,
      env: 'EMAIL_VERIFICATION_VERIFIED_TTL_SECONDS'
    },
    recordRetentionSeconds: {
      doc: 'How long a verification record is kept before the TTL index deletes it, in seconds. Must be at least linkTtlSeconds + verifiedTtlSeconds, so a record outlives its verification.',
      format: POSITIVE_INT,
      default: 86400,
      env: 'EMAIL_VERIFICATION_RECORD_RETENTION_SECONDS'
    },
    resendCooldownSeconds: {
      doc: 'Minimum time between two verification emails for the same journey, in seconds.',
      format: POSITIVE_INT,
      default: 60,
      env: 'EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS'
    },
    maxSendsPerEmailPerHour: {
      doc: 'Most verification emails sent to one email address in an hour.',
      format: POSITIVE_INT,
      default: 5,
      env: 'EMAIL_VERIFICATION_MAX_SENDS_PER_EMAIL_PER_HOUR'
    },
    maxSendsPerJourneyPerHour: {
      doc: 'Most verification emails sent for one journey in an hour.',
      format: POSITIVE_INT,
      default: 5,
      env: 'EMAIL_VERIFICATION_MAX_SENDS_PER_JOURNEY_PER_HOUR'
    },
    maxSendsGlobalPerHour: {
      doc: 'Most verification emails sent by the service in an hour, across all journeys. Protects the Notify quota.',
      format: POSITIVE_INT,
      default: 1000,
      env: 'EMAIL_VERIFICATION_MAX_SENDS_GLOBAL_PER_HOUR'
    },
    linkBaseUrl: {
      doc: "The frontend's public origin that magic links point at, e.g. https://example.gov.uk (no path or trailing slash). Must be https except on the local tier. Set per environment. Empty = verification requests are refused (503).",
      format: String,
      default: '',
      env: 'EMAIL_VERIFICATION_LINK_BASE_URL'
    },
    hashSecret: {
      doc: 'HMAC key for hashing email addresses in rate-limit keys and audit records, so no plain address is stored there. Set via CDP Secrets; never committed. Empty = verification requests are refused (503).',
      format: String,
      default: '',
      sensitive: true,
      env: 'EMAIL_VERIFICATION_HASH_SECRET'
    },
    requiredForRegistration: {
      doc: "Whether POST /register needs x-journey-token and a verified contact email for that journey. Defaults to false until every tier's frontend sends the journey token to /register; turn on per tier once it does. Deployed tiers warn at boot while it's off.",
      format: Boolean,
      default: false,
      env: 'EMAIL_VERIFICATION_REQUIRED_FOR_REGISTRATION'
    }
  },
  // API authorisation (EQ-413). Protected routes require a bearer token:
  //   live  - a Microsoft Entra JWT, signature-verified against the tenant JWKS
  //           with issuer + audience checks.
  //   mock  - the token is decoded WITHOUT signature verification (local/CI only,
  //           never production) so the API can be exercised without a live IdP.
  auth: {
    mode: {
      doc: 'API auth mode: mock (decode token, no IdP; local only) or live (verify Entra JWTs via JWKS). Defaults to live on every deployed tier.',
      format: ['mock', 'live'],
      default: isLocalTier ? 'mock' : 'live',
      env: 'AUTH_MODE'
    },
    entra: {
      tenantId: {
        doc: 'Entra tenant (directory) id — issuer and JWKS URI are derived from it',
        format: String,
        default: '',
        env: 'ENTRA_TENANT_ID'
      },
      audience: {
        doc: 'Expected token audience (the API app-registration id / app-id-uri). Required in live mode.',
        format: String,
        default: '',
        env: 'ENTRA_API_AUDIENCE'
      },
      issuer: {
        doc: 'Expected token issuer. Empty = derive the v2.0 issuer from tenantId.',
        format: String,
        default: '',
        env: 'ENTRA_ISSUER'
      },
      jwksUri: {
        doc: 'JWKS endpoint. Empty = derive from tenantId.',
        format: String,
        default: '',
        env: 'ENTRA_JWKS_URI'
      },
      roleValues: {
        doc: 'Entra app-role value(s) that grant case-officer access, comma-separated (e.g. "case_officer" or "case_officer,admin"); enforced as a route scope',
        format: String,
        default: 'case_officer',
        env: 'ENTRA_CASE_OFFICER_ROLE_VALUES'
      },
      requiredScope: {
        doc: 'Required OAuth scope the access token must carry in its `scp` claim (EQ-442). Use the SHORT scope name only (e.g. "access_as_user") — this is what Entra puts in `scp`. Do NOT paste the frontend\'s ENTRA_API_SCOPE App-ID-URI value (api://<client-id>/access_as_user); that never matches `scp`. Empty = not enforced (an ID token / no-scope token is accepted). Set once the frontend forwards a scoped access token.',
        format: String,
        default: '',
        env: 'ENTRA_REQUIRED_SCOPE'
      }
    }
  },
  addressService: {
    baseUrl: {
      doc: 'Address service base URL on APIM, including the version path segment. Empty = the address service is not configured.',
      format: String,
      default: '',
      env: 'ADDRESS_SERVICE_BASE_URL'
    },
    tenantId: {
      doc: 'Entra tenant id the address service access token is requested from',
      format: String,
      default: '',
      env: 'ADDRESS_SERVICE_TENANT_ID'
    },
    clientId: {
      doc: "Entra client id (the shared APIM client app) that trusts this service's AWS role through a federated credential",
      format: String,
      default: '',
      env: 'ADDRESS_SERVICE_CLIENT_ID'
    },
    scope: {
      doc: 'Scope requested for the address service, e.g. api://<api-app-id>/.default',
      format: String,
      default: '',
      env: 'ADDRESS_SERVICE_SCOPE'
    }
  },
  googleAnalytics: {
    measurementId: {
      doc: 'GA4 web stream for server journey event counts. Sending is disabled unless both GA settings are set; enable only after service owner/data protection approval.',
      format: String,
      default: '',
      env: 'GA_MEASUREMENT_ID'
    },
    apiSecret: {
      doc: 'Measurement Protocol API secret for the configured stream. Set through CDP Secrets only after approval; leave unset on local and perf-test.',
      format: String,
      default: '',
      env: 'GA_API_SECRET',
      sensitive: true
    }
  },
  journeyToken: {
    secret: {
      doc: 'Shared HMAC secret for verifying signed journey-tracking beacon tokens (EQ-472). Set via CDP Secrets — the SAME value as the frontend JOURNEY_TOKEN_SECRET, per tier; never committed. Empty = verification disabled (local/unconfigured tiers accept unsigned beacons).',
      format: String,
      default: '',
      env: 'JOURNEY_TOKEN_SECRET',
      sensitive: true
    }
  },
  // External-user RBAC: the access token issued after a successful magic-link
  // email verification, scoped to the single registration the applicant is
  // permitted to view/edit. Distinct from the link token (one-time, used only
  // to prove inbox ownership) and from the journey token (session tracking) —
  // this is the actual authorisation credential for record-level access.
  externalUser: {
    tokenSecret: {
      doc: 'HMAC secret used to sign/verify external-user access tokens issued after email verification. Set via CDP Secrets, never committed. Empty = fails closed (no external-user token can be issued or verified) outside local tier.',
      format: String,
      default: '',
      env: 'EXTERNAL_USER_TOKEN_SECRET',
      sensitive: true
    },
    tokenTtlSeconds: {
      doc: 'Lifetime (seconds) of an external-user access token before it must be re-issued via a fresh email verification.',
      format: 'nat',
      default: 1800,
      env: 'EXTERNAL_USER_TOKEN_TTL_SECONDS'
    },
    maxDeniedEntitlementAttempts: {
      doc: 'Most denied entitlement checks (wrong or non-existent registration reference) a single pending magic link may be tried against before it is hard-invalidated (superseded), forcing the applicant to request a new link. Confirmed with the team (BE-816 follow-up): 3.',
      format: POSITIVE_INT,
      default: 3,
      env: 'EXTERNAL_USER_MAX_DENIED_ENTITLEMENT_ATTEMPTS'
    }
  },
  // Feature flags, one Boolean per flag declared in src/feature-flags/definitions.js (env FEATURE_FLAG_<NAME>). Default off,
  // except on ALL_FEATURES_ON_ENVIRONMENTS (dev), where every flag defaults on.
  featureFlags: buildFeatureFlagsConfigSchema(FEATURE_FLAG_DEFINITIONS, {
    allOn: allFeaturesOn
  })
})

config.validate({ allowed: 'strict' })
validateEmailVerificationConfig(config)

// Fail at startup, not at request time: a missing secret must never turn
// into a 500 for a caller who has already used up their one-time magic
// link. Local tier is exempt so the app can boot without CDP Secrets while
// the external-user routes are simply unusable until it's set.
if (
  config.get('cdpEnvironment') !== 'local' &&
  !config.get('externalUser.tokenSecret')
) {
  throw new Error(
    'externalUser.tokenSecret (EXTERNAL_USER_TOKEN_SECRET) must be set outside the local tier'
  )
}
