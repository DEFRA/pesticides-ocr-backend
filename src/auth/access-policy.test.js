import { describe, test, expect, vi, beforeEach } from 'vitest'

import {
  ACTION,
  POLICY,
  RECORD_SCOPE,
  allowedActions,
  assertPolicy,
  authorise,
  recordFilter,
  requireAccess,
  requireStaff
} from './access-policy.js'
import { ownsRegistration } from './require-own-registration.js'
import {
  ENTRA_STRATEGY_NAME,
  EXTERNAL_STRATEGY_NAME,
  IDENTITY_TYPE
} from './strategy-name.js'

vi.mock('./require-own-registration.js', () => ({
  ownsRegistration: vi.fn()
}))

const caseOfficer = {
  identityType: IDENTITY_TYPE.INTERNAL,
  roles: ['case_officer']
}
const externalUser = {
  identityType: IDENTITY_TYPE.EXTERNAL,
  roles: ['external_user']
}

const requestFor = (credentials) => ({ auth: { credentials } })

describe('requireAccess', () => {
  test('a staff-only action uses the Entra strategy and staff roles', () => {
    expect(requireAccess(ACTION.SEARCH)).toEqual({
      strategies: [ENTRA_STRATEGY_NAME],
      scope: ['case_officer']
    })
  })

  test('a shared action accepts both strategies and both roles', () => {
    expect(requireAccess(ACTION.READ)).toEqual({
      strategies: [ENTRA_STRATEGY_NAME, EXTERNAL_STRATEGY_NAME],
      scope: ['case_officer', 'external_user']
    })
  })

  test('every action has at least one role', () => {
    for (const action of Object.values(ACTION)) {
      expect(() => requireAccess(action)).not.toThrow()
    }
  })

  test('an action no role has fails loudly', () => {
    expect(() => requireAccess('registration:unknown')).toThrow(
      /no role may use this route/
    )
  })
})

describe('requireStaff', () => {
  test('allows only the Entra roles', () => {
    expect(requireStaff()).toEqual({
      strategies: [ENTRA_STRATEGY_NAME],
      scope: ['case_officer']
    })
  })
})

describe('allowedActions', () => {
  test('a case officer can do everything', () => {
    expect(allowedActions(caseOfficer)).toEqual(Object.values(ACTION))
  })

  test('an external user can only read and update', () => {
    expect(allowedActions(externalUser)).toEqual([ACTION.READ, ACTION.UPDATE])
  })

  test('a role only counts on its own sign-in', () => {
    expect(
      allowedActions({
        identityType: IDENTITY_TYPE.INTERNAL,
        roles: ['external_user']
      })
    ).toEqual([])
    expect(
      allowedActions({
        identityType: IDENTITY_TYPE.EXTERNAL,
        roles: ['case_officer']
      })
    ).toEqual([])
  })

  test('roles not in the policy grant nothing', () => {
    expect(
      allowedActions({
        identityType: IDENTITY_TYPE.INTERNAL,
        roles: ['admin']
      })
    ).toEqual([])
    expect(allowedActions({ identityType: IDENTITY_TYPE.INTERNAL })).toEqual([])
  })
})

describe('recordFilter', () => {
  test('a case officer sees all records', () => {
    expect(recordFilter(caseOfficer, ACTION.SEARCH)).toEqual({})
  })

  test('refuses a caller with no grant for the action', () => {
    expect(() => recordFilter(externalUser, ACTION.SEARCH)).toThrow(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 403 })
      })
    )
  })

  test('refuses a grant that has no list filter', () => {
    expect(() => recordFilter(externalUser, ACTION.READ)).toThrow(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 403 })
      })
    )
  })
})

describe('authorise', () => {
  beforeEach(() => {
    vi.mocked(ownsRegistration).mockReset()
  })

  test('lets a case officer at any record', async () => {
    await expect(
      authorise(requestFor(caseOfficer), {
        action: ACTION.DELETE,
        reference: 'OCR-AAA-001'
      })
    ).resolves.toBeUndefined()
    expect(ownsRegistration).not.toHaveBeenCalled()
  })

  test('lets an external user at a record they own', async () => {
    vi.mocked(ownsRegistration).mockResolvedValue(true)
    const request = requestFor(externalUser)

    await expect(
      authorise(request, { action: ACTION.UPDATE, reference: 'OCR-AAA-001' })
    ).resolves.toBeUndefined()
    expect(ownsRegistration).toHaveBeenCalledWith(request, 'OCR-AAA-001')
  })

  test('refuses an external user a record they do not own', async () => {
    vi.mocked(ownsRegistration).mockResolvedValue(false)

    await expect(
      authorise(requestFor(externalUser), {
        action: ACTION.READ,
        reference: 'OCR-BBB-002'
      })
    ).rejects.toMatchObject({ output: { statusCode: 403 } })
  })

  test('refuses an external user an action they have no grant for, even on their own record', async () => {
    vi.mocked(ownsRegistration).mockResolvedValue(true)

    await expect(
      authorise(requestFor(externalUser), {
        action: ACTION.DELETE,
        reference: 'OCR-AAA-001'
      })
    ).rejects.toMatchObject({ output: { statusCode: 403 } })
    expect(ownsRegistration).not.toHaveBeenCalled()
  })

  test('does not name the reference in the error', async () => {
    vi.mocked(ownsRegistration).mockResolvedValue(false)

    await expect(
      authorise(requestFor(externalUser), {
        action: ACTION.READ,
        reference: 'OCR-BBB-002'
      })
    ).rejects.toSatisfy((err) => !err.message.includes('OCR-BBB-002'))
  })
})

describe('assertPolicy', () => {
  const role = (grant) => ({
    test_role: {
      identity: IDENTITY_TYPE.INTERNAL,
      actions: [ACTION.READ],
      records: RECORD_SCOPE.ALL,
      ...grant
    }
  })

  test('accepts the real policy', () => {
    expect(() => assertPolicy(POLICY)).not.toThrow()
  })

  test('refuses staff-only actions for an external role', () => {
    expect(() =>
      assertPolicy(
        role({
          identity: IDENTITY_TYPE.EXTERNAL,
          actions: [ACTION.DELETE],
          records: RECORD_SCOPE.OWN
        })
      )
    ).toThrow(/staff only/)
  })

  test('refuses history or metrics on less than all records', () => {
    expect(() =>
      assertPolicy(
        role({ actions: [ACTION.HISTORY], records: RECORD_SCOPE.OWN })
      )
    ).toThrow(/needs all records/)
    expect(() =>
      assertPolicy(
        role({ actions: [ACTION.METRICS], records: RECORD_SCOPE.OWN })
      )
    ).toThrow(/needs all records/)
  })

  test('refuses an unknown identity, action or record scope', () => {
    expect(() => assertPolicy(role({ identity: 'robot' }))).toThrow(
      /unknown identity/
    )
    expect(() =>
      assertPolicy(role({ actions: ['registration:anything'] }))
    ).toThrow(/unknown action/)
    expect(() =>
      assertPolicy(role({ records: { allows: () => true } }))
    ).toThrow(/unknown record scope/)
  })
})
