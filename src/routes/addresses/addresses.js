import Joi from 'joi'
import Boom from '@hapi/boom'

import { createLogger } from '#/common/helpers/logging/logger.js'
import { withErrorCode } from '#/common/helpers/error-code.js'
import { requireJourneyId } from '#/common/helpers/require-journey-id.js'
import {
  ADDRESS_SEARCH_FAILED,
  VALIDATION_ERROR
} from '#/common/constants/error-codes.js'
import { findAddresses } from '#/services/address-service/addresses.js'

const logger = createLogger()

const BUILDING_MAX_LENGTH = 100

const querySchema = Joi.object({
  postcode: Joi.string()
    .trim()
    .pattern(/^[A-Z]{1,2}\d[\dA-Z]?\s?\d[A-Z]{2}$/i)
    .required(),
  building: Joi.string().trim().max(BUILDING_MAX_LENGTH).allow('').optional()
})

const validationSummary = (error) =>
  (error.details ?? []).map(({ path, type }) => ({
    field: path.join('.'),
    type
  }))

function failValidation(_request, _h, error) {
  logger.warn(
    { validation: validationSummary(error) },
    'Invalid address search request'
  )
  throw withErrorCode(
    Boom.badRequest('Invalid request query input'),
    VALIDATION_ERROR
  )
}

export const addresses = {
  method: 'GET',
  path: '/addresses',
  options: {
    validate: {
      query: querySchema,
      failAction: failValidation
    }
  },
  handler: async (request, h) => {
    requireJourneyId(request)

    try {
      return h.response({ addresses: await findAddresses(request.query) })
    } catch (error) {
      logger.error(error, 'Address search failed')
      throw withErrorCode(
        Boom.badGateway('The address search failed'),
        ADDRESS_SEARCH_FAILED
      )
    }
  }
}
