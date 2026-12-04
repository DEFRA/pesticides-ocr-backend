import Boom from '@hapi/boom'

import { createFeatureFlags } from '#/feature-flags/feature-flags.js'

// Route option key used to gate a route behind a flag:
//   options: { plugins: { featureFlag: FEATURE_FLAGS.REGISTER_SEARCH } }
export const FEATURE_FLAG_ROUTE_OPTION = 'featureFlag'

const routeFlag = (route) => route.settings.plugins?.[FEATURE_FLAG_ROUTE_OPTION]

// - decorates `server.featureFlags` / `request.featureFlags` (see createFeatureFlags) for code-level checks;
// - returns 404 for a route gated by a disabled flag, so the feature looks absent.
// - fails start-up if any route references an undeclared flag.
export const featureFlags = {
  plugin: {
    name: 'feature-flags',
    register(server, options) {
      const flags = createFeatureFlags(options.flags)

      server.decorate('server', 'featureFlags', flags)
      server.decorate('request', 'featureFlags', flags)

      server.ext('onPreStart', () => {
        for (const route of server.table()) {
          const name = routeFlag(route)
          if (name !== undefined) {
            flags.assertKnown(name)
          }
        }
      })

      // Runs onPreAuth, so a disabled protected route never reveals itself with a 401/403
      server.ext('onPreAuth', (request, h) => {
        const name = routeFlag(request.route)
        if (name !== undefined && !flags.isEnabled(name)) {
          throw Boom.notFound()
        }
        return h.continue
      })

      server.log(
        ['feature-flags', 'info'],
        `Feature flags: ${JSON.stringify(flags.all())}`
      )
    }
  }
}
