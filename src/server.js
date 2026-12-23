import Hapi from '@hapi/hapi'

import { secureContext } from '@defra/hapi-secure-context'

import { config } from '#/config.js'
import { auth } from '#/auth/auth.js'
import { router } from '#/plugins/router.js'
import { requestLogger } from '#/plugins/request-logger.js'
import { mongoDb } from '#/plugins/mongodb.js'
import { featureFlags } from '#/plugins/feature-flags.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { pulse } from '#/plugins/pulse.js'
import { requestTracing } from '#/plugins/request-tracing.js'
import { setupProxy } from '#/common/helpers/proxy/setup-proxy.js'
import { runNotifyTlsProbe } from '#/common/helpers/proxy/notify-tls-probe.js'
import { metrics } from '@defra/cdp-metrics'

export async function createServer() {
  setupProxy()
  runNotifyTlsProbe().catch(() => {})
  const server = Hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    routes: {
      validate: {
        options: {
          abortEarly: false
        },
        failAction
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

  // Hapi Plugins:
  // requestLogger  - automatically logs incoming requests
  // requestTracing - trace header logging and propagation
  // secureContext  - loads CA certificates from environment config
  // pulse          - provides shutdown handlers
  // mongoDb        - sets up mongo connection pool and attaches to `server` and `request` objects
  // featureFlags   - attaches `featureFlags` to `server` and `request`; 404s routes gated by a disabled flag
  // router         - routes used in the app
  await server.register([
    requestLogger,
    requestTracing,
    metrics,
    secureContext,
    pulse,
    {
      plugin: mongoDb,
      options: config.get('mongo')
    },
    {
      plugin: featureFlags,
      options: { flags: config.get('featureFlags') }
    },
    auth, // registers the entra-bearer strategy before routes reference it
    router
  ])

  return server
}
