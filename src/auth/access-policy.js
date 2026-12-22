import Boom from '@hapi/boom'

import {
  ADDRESS_REGION,
  ADDRESS_REGIONS
} from '#/common/constants/registration-answers.js'
import {
  CASE_OFFICER_ROLE,
  DG_ENGLAND_ROLE,
  DG_SCOTLAND_ROLE,
  DG_WALES_ROLE,
  EXTERNAL_USER_ROLE,
  HSE_USER_ROLE
} from '#/common/constants/roles.js'
import { ownsRegistration } from './require-own-registration.js'
import {
  ENTRA_STRATEGY_NAME,
  EXTERNAL_STRATEGY_NAME,
  IDENTITY_TYPE
} from './strategy-name.js'

export const ACTION = Object.freeze({
  READ: 'registration:read',
  UPDATE: 'registration:update',
  DELETE: 'registration:delete',
  SEARCH: 'registration:search',
  EXPORT: 'registration:export',
  HISTORY: 'registration:history',
  METRICS: 'metrics:read'
})

export const RECORD_SCOPE = Object.freeze({
  ALL: Object.freeze({
    filter: () => ({}),
    allows: async () => true
  }),
  OWN: Object.freeze({
    allows: (_grant, request, reference) => ownsRegistration(request, reference)
  }),
  REGION: Object.freeze({
    filter: ({ regions }) => ({ 'address.addressRegion': { $in: regions } }),
    allows: async ({ regions }, request, reference) => {
      const registration =
        await request.registrations.findByReference(reference)
      return regions.includes(registration?.address?.addressRegion)
    }
  })
})

const STRATEGY_FOR = Object.freeze({
  [IDENTITY_TYPE.INTERNAL]: ENTRA_STRATEGY_NAME,
  [IDENTITY_TYPE.EXTERNAL]: EXTERNAL_STRATEGY_NAME
})

const EXTERNAL_ACTIONS = new Set([ACTION.READ, ACTION.UPDATE])

const ALL_RECORDS_ONLY_ACTIONS = new Set([ACTION.HISTORY, ACTION.METRICS])

function dgGrant(region) {
  return {
    identity: IDENTITY_TYPE.INTERNAL,
    actions: [ACTION.READ, ACTION.SEARCH, ACTION.EXPORT],
    records: RECORD_SCOPE.REGION,
    regions: [region]
  }
}

export const POLICY = Object.freeze({
  [CASE_OFFICER_ROLE]: {
    identity: IDENTITY_TYPE.INTERNAL,
    actions: Object.values(ACTION),
    records: RECORD_SCOPE.ALL
  },
  [HSE_USER_ROLE]: {
    identity: IDENTITY_TYPE.INTERNAL,
    actions: [
      ACTION.READ,
      ACTION.SEARCH,
      ACTION.EXPORT,
      ACTION.HISTORY,
      ACTION.METRICS
    ],
    records: RECORD_SCOPE.ALL
  },
  [DG_ENGLAND_ROLE]: dgGrant(ADDRESS_REGION.ENGLAND),
  [DG_SCOTLAND_ROLE]: dgGrant(ADDRESS_REGION.SCOTLAND),
  [DG_WALES_ROLE]: dgGrant(ADDRESS_REGION.WALES),
  [EXTERNAL_USER_ROLE]: {
    identity: IDENTITY_TYPE.EXTERNAL,
    actions: [ACTION.READ, ACTION.UPDATE],
    records: RECORD_SCOPE.OWN
  }
})

function assertAction(role, { identity, records }, action) {
  if (!Object.values(ACTION).includes(action)) {
    throw new Error(`access policy: ${role} has an unknown action`)
  }
  if (identity === IDENTITY_TYPE.EXTERNAL && !EXTERNAL_ACTIONS.has(action)) {
    throw new Error(`access policy: ${action} is staff only (${role})`)
  }
  if (ALL_RECORDS_ONLY_ACTIONS.has(action) && records !== RECORD_SCOPE.ALL) {
    throw new Error(`access policy: ${action} needs all records (${role})`)
  }
}

function assertRegions(role, regions) {
  if (
    !Array.isArray(regions) ||
    regions.length === 0 ||
    !regions.every((region) => ADDRESS_REGIONS.includes(region))
  ) {
    throw new Error(`access policy: ${role} has unknown regions`)
  }
}

export function assertPolicy(policy) {
  for (const [role, grant] of Object.entries(policy)) {
    if (!Object.hasOwn(STRATEGY_FOR, grant.identity)) {
      throw new Error(`access policy: ${role} has an unknown identity`)
    }
    if (!Object.values(RECORD_SCOPE).includes(grant.records)) {
      throw new Error(`access policy: ${role} has an unknown record scope`)
    }
    if (grant.records === RECORD_SCOPE.REGION) {
      assertRegions(role, grant.regions)
    }
    for (const action of grant.actions) {
      assertAction(role, grant, action)
    }
  }
}

assertPolicy(POLICY)

const rolesAllowedTo = (action) =>
  Object.keys(POLICY).filter((role) => POLICY[role].actions.includes(action))

export function grantsFor({ identityType, roles = [] }, action) {
  return roles
    .filter((role) => Object.hasOwn(POLICY, role))
    .map((role) => POLICY[role])
    .filter(
      (grant) =>
        grant.identity === identityType && grant.actions.includes(action)
    )
}

export const allowedActions = (credentials) =>
  Object.values(ACTION).filter(
    (action) => grantsFor(credentials, action).length > 0
  )

function routeAuth(roles) {
  if (roles.length === 0) {
    throw new Error('access policy: no role may use this route')
  }
  return {
    strategies: [
      ...new Set(roles.map((role) => STRATEGY_FOR[POLICY[role].identity]))
    ],
    scope: roles
  }
}

export const requireAccess = (action) => routeAuth(rolesAllowedTo(action))

export const requireStaff = () =>
  routeAuth(
    Object.keys(POLICY).filter(
      (role) => POLICY[role].identity === IDENTITY_TYPE.INTERNAL
    )
  )

export function recordFilter(credentials, action) {
  const filters = grantsFor(credentials, action)
    .filter(({ records }) => records.filter)
    .map((grant) => grant.records.filter(grant))

  if (filters.length === 0) {
    throw Boom.forbidden('Not authorised to list registrations')
  }
  if (filters.some((filter) => Object.keys(filter).length === 0)) {
    return {}
  }
  return filters.length === 1 ? filters[0] : { $or: filters }
}

export async function authorise(request, { action, reference }) {
  for (const grant of grantsFor(request.auth.credentials, action)) {
    if (await grant.records.allows(grant, request, reference)) {
      return
    }
  }
  throw Boom.forbidden('Not authorised to access this registration')
}
