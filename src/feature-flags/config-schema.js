export const FEATURE_FLAG_ENV_PREFIX = 'FEATURE_FLAG_'

// registerSearch -> FEATURE_FLAG_REGISTER_SEARCH
export function toFeatureFlagEnvName(name) {
  return (
    FEATURE_FLAG_ENV_PREFIX +
    name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()
  )
}

export function buildFeatureFlagsConfigSchema(
  definitions,
  { allOn = false } = {}
) {
  return Object.fromEntries(
    Object.entries(definitions).map(([name, definition]) => [
      name,
      {
        doc: definition.description,
        format: 'strict-boolean',
        default: allOn || (definition.default ?? false),
        env: toFeatureFlagEnvName(name)
      }
    ])
  )
}
