// Read-only view over resolved flag values (normally `config.get('featureFlags')`).
// Asking for an undeclared flag throws, so a typo fails loudly instead of silently reading as "off".
export function createFeatureFlags(values) {
  const flags = Object.freeze({ ...values })

  const assertKnown = (name) => {
    if (!Object.hasOwn(flags, name)) {
      throw new Error(
        `Unknown feature flag "${name}" - declare it in src/feature-flags/definitions.js`
      )
    }
  }

  return Object.freeze({
    assertKnown,
    isEnabled(name) {
      assertKnown(name)
      return flags[name] === true
    },
    all: () => ({ ...flags })
  })
}
