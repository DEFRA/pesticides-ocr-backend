import { FEATURE_FLAG_ROUTE_OPTION } from '#/plugins/feature-flags.js'

export function withFeatureFlag(flag, routes) {
  if (Array.isArray(routes)) {
    return routes.map((route) => withFeatureFlag(flag, route))
  }
  const options = routes.options ?? {}
  return {
    ...routes,
    options: {
      ...options,
      plugins: { ...options.plugins, [FEATURE_FLAG_ROUTE_OPTION]: flag }
    }
  }
}
