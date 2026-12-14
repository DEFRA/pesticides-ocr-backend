import { describe, test, expect } from 'vitest'

import { createFeatureFlags } from '#/feature-flags/feature-flags.js'
import {
  buildFeatureFlagsConfigSchema,
  toFeatureFlagEnvName
} from '#/feature-flags/config-schema.js'

describe('createFeatureFlags', () => {
  const flags = createFeatureFlags({ onFlag: true, offFlag: false })

  test('reports whether a declared flag is enabled', () => {
    expect(flags.isEnabled('onFlag')).toBe(true)
    expect(flags.isEnabled('offFlag')).toBe(false)
  })

  test('throws for an undeclared flag rather than reading it as off', () => {
    expect(() => flags.isEnabled('typoFlag')).toThrow(
      'Unknown feature flag "typoFlag"'
    )
  })

  test('all() returns a copy that cannot change the resolved values', () => {
    const snapshot = flags.all()
    snapshot.offFlag = true
    expect(flags.isEnabled('offFlag')).toBe(false)
    expect(flags.all()).toEqual({ onFlag: true, offFlag: false })
  })
})

describe('buildFeatureFlagsConfigSchema', () => {
  test('derives FEATURE_FLAG_<CONSTANT_CASE> env names', () => {
    expect(toFeatureFlagEnvName('registerSearch')).toBe(
      'FEATURE_FLAG_REGISTER_SEARCH'
    )
    expect(toFeatureFlagEnvName('ocrV2Upload')).toBe(
      'FEATURE_FLAG_OCR_V2_UPLOAD'
    )
  })

  test('gives every flag a Boolean schema, defaulting to off', () => {
    expect(
      buildFeatureFlagsConfigSchema({
        newThing: { description: 'A new thing' },
        onByDefault: { description: 'On', default: true }
      })
    ).toEqual({
      newThing: {
        doc: 'A new thing',
        format: 'strict-boolean',
        default: false,
        env: 'FEATURE_FLAG_NEW_THING'
      },
      onByDefault: {
        doc: 'On',
        format: 'strict-boolean',
        default: true,
        env: 'FEATURE_FLAG_ON_BY_DEFAULT'
      }
    })
  })
})

describe('buildFeatureFlagsConfigSchema with allOn', () => {
  test('defaults every flag on, whatever its own default', () => {
    const schema = buildFeatureFlagsConfigSchema(
      { newThing: { description: 'A new thing', default: false } },
      { allOn: true }
    )
    expect(schema.newThing.default).toBe(true)
  })
})
