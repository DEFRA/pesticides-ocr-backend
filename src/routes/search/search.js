import { config } from '#/config.js'
import { ACTION, recordFilter, requireAccess } from '#/auth/access-policy.js'
import {
  searchQuerySchema,
  failWithBadRequest,
  noStoreCache
} from '#/common/helpers/search-query.js'
import { searchRegistrations } from '#/services/search/search.js'

export const search = [
  {
    method: 'GET',
    path: '/search',
    options: {
      auth: requireAccess(ACTION.SEARCH),
      cache: noStoreCache,
      validate: {
        query: searchQuerySchema(config.get('search.maxPageSize')),
        options: { abortEarly: false },
        failAction: failWithBadRequest
      }
    },
    handler: async (request, h) => {
      const { page, pageSize, ...criteria } = request.query

      return h.response(
        await searchRegistrations(request.registrations, criteria, {
          page,
          pageSize,
          scope: recordFilter(request.auth.credentials, ACTION.SEARCH)
        })
      )
    }
  }
]
