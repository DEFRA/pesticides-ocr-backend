export const getFeatureFlags = {
  method: 'GET',
  path: '/feature-flags',
  handler: (request, h) =>
    h.response({ featureFlags: request.featureFlags.all() })
}
