import { buildSearchFilter, withScope } from './search-filter.js'

// The /export free-text match: registrations matching a term, newest first.
// Returns the stored registrations unchanged; building the CSV is the caller's
// job.
export function queryRegistrations(
  registrations,
  { query = '', limit, scope } = {}
) {
  return registrations.search(withScope(scope, buildSearchFilter(query)), {
    sort: { submittedAt: -1 },
    limit
  })
}
