// A Boolean set only by the exact env strings 'true' or 'false'. Convict's
// built-in Boolean coerces every other string (e.g. '0', 'off', a typo) to true,
// which would silently switch a feature flag on; those fail at startup instead.
const STRICT_BOOLEAN_STRINGS = { true: true, false: false }

export const convictValidateStrictBoolean = {
  name: 'strict-boolean',
  validate: function validateStrictBoolean(value) {
    if (typeof value !== 'boolean') {
      throw new TypeError("must be 'true' or 'false'")
    }
  },
  coerce: (value) =>
    Object.hasOwn(STRICT_BOOLEAN_STRINGS, value)
      ? STRICT_BOOLEAN_STRINGS[value]
      : value
}
