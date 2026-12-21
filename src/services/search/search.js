import { config } from '#/config.js'
import { UNVERSIONED } from '#/common/constants/history.js'
import { queryRegistrations } from './helpers/query-registrations.js'
import { buildCriteriaFilter, withScope } from './helpers/search-filter.js'

const searchSort = { submittedAt: -1, reference: 1 }

const registerProjection = {
  reference: 1,
  submittedAt: 1,
  status: 1,
  businessName: 1,
  businessActivities: 1,
  address: 1,
  primaryContact: 1,
  'usingPPPs.quantity': 1,
  version: 1
}

export async function searchRegistrations(
  registrations,
  criteria,
  { page, pageSize, scope }
) {
  const filter = withScope(scope, buildCriteriaFilter(criteria))
  const [records, total] = await Promise.all([
    registrations.search(filter, {
      sort: searchSort,
      projection: registerProjection,
      skip: (page - 1) * pageSize,
      limit: pageSize
    }),
    registrations.count(filter)
  ])

  return {
    // The version is what a change, such as a delete, must say it loaded.
    data: records.map((record) => ({
      ...record,
      version: record.version ?? UNVERSIONED
    })),
    pagination: {
      page,
      pageSize,
      totalRecords: total,
      totalPages: Math.ceil(total / pageSize)
    }
  }
}

const REFERENCE_PATTERN = /^([A-Z0-9]+)-[A-Z0-9]{3}-[A-Z0-9]{3}$/

// The accepted prefix is the one registrations are generated with
// (`referencePrefix`), so the validator can't disagree with the generator.
function validateReferenceNumber(referenceNumber) {
  const match = REFERENCE_PATTERN.exec(referenceNumber)
  return match !== null && match[1] === config.get('referencePrefix')
}

// Resolves an /export query to its rows. Returns a tagged result instead of
// throwing, so the route maps each outcome to its own response:
//
//   { invalidReference: true }  the reference is not a well-formed reference
//   { single: doc | null }      a reference was given
//   { list: [...] }             a free-text term was given (blank = everything)
export async function resolveQuery(
  registrations,
  { reference, q } = {},
  { limit = config.get('export.maxRows'), scope } = {}
) {
  if (reference === undefined) {
    return {
      list: await queryRegistrations(registrations, { query: q, limit, scope })
    }
  }

  if (!validateReferenceNumber(reference)) {
    return { invalidReference: true }
  }

  const [single = null] = await registrations.search(
    withScope(scope, { reference }),
    { limit: 1 }
  )
  return { single }
}

export { validateReferenceNumber }
