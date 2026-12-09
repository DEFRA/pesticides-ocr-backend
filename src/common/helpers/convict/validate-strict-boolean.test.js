import { convictValidateStrictBoolean } from './validate-strict-boolean.js'

describe('#convictValidateStrictBoolean', () => {
  test.each([
    ['true', true],
    ['false', false]
  ])('coerces the environment string %s to %s', (value, expected) => {
    const coerced = convictValidateStrictBoolean.coerce(value)
    expect(coerced).toBe(expected)
    expect(() => convictValidateStrictBoolean.validate(coerced)).not.toThrow()
  })

  test.each(['0', '1', 'off', 'no', 'yes', 'TRUE', 'ture', ''])(
    'rejects the environment string %j after coercion',
    (value) => {
      const coerced = convictValidateStrictBoolean.coerce(value)
      expect(() => convictValidateStrictBoolean.validate(coerced)).toThrow(
        "must be 'true' or 'false'"
      )
    }
  )
})
