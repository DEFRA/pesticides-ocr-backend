import Boom from '@hapi/boom'

import { createFeatureFlags } from '#/feature-flags/feature-flags.js'

// Route option key used to gate a route behind a flag, or a list of flags
// (served when any one of them is on):
//   options: { plugins: { featureFlag: FEATURE_FLAGS.REGISTER_SEARCH } }
export const FEATURE_FLAG_ROUTE_OPTION = 'featureFlag'

const routeFlags = (route) => {
  const flag = route.settings.plugins?.[FEATURE_FLAG_ROUTE_OPTION]
  if (flag === undefined) {
    return undefined
  }
  return [flag].flat()
}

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
          const names = routeFlags(route)
          if (names?.length === 0) {
            throw new Error(
              `Route ${route.method.toUpperCase()} ${route.path} has an empty feature flag list`
            )
          }
          names?.forEach(flags.assertKnown)
        }
      })

      // Runs onPreAuth, so a disabled protected route never reveals itself with a 401/403
      server.ext('onPreAuth', (request, h) => {
        const names = routeFlags(request.route)
        if (names !== undefined && !names.some(flags.isEnabled)) {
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
