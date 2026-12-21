import { createHmac } from 'node:crypto'
import Hapi from '@hapi/hapi'

import { auth } from '#/auth/auth.js'
import { config } from '#/config.js'
import { createLogger } from '#/common/helpers/logging/logger.js'
import { FEATURE_FLAG_DEFINITIONS } from '#/feature-flags/definitions.js'
import { featureFlags } from '#/plugins/feature-flags.js'
import { router } from '#/plugins/router.js'
import { findAddresses } from '#/services/address-service/addresses.js'

vi.mock('#/services/address-service/addresses.js', () => ({
  findAddresses: vi.fn()
}))

const JOURNEY_SECRET = 'journey-test-secret'
const journeyToken = (nonce) =>
  `${nonce}.${createHmac('sha256', JOURNEY_SECRET).update(nonce).digest('hex')}`
const JOURNEY_HEADERS = { 'x-journey-token': journeyToken('journey-1') }

const allOn = Object.fromEntries(
  Object.keys(FEATURE_FLAG_DEFINITIONS).map((name) => [name, true])
)

const ADDRESS = {
  addressLine1: '1 Example Street',
  addressTown: 'Exampletown',
  addressPostcode: 'AA1 1AA',
  addressRegion: 'england'
}

describe('GET /addresses', () => {
  let server
  let originalJourneySecret
  const logger = createLogger()

  beforeAll(async () => {
    server = Hapi.server()
    await server.register([
      auth,
      { plugin: featureFlags, options: { flags: allOn } },
      router
    ])
    await server.initialize()
    originalJourneySecret = config.get('journeyToken.secret')
  })

  beforeEach(() => {
    config.set('journeyToken.secret', JOURNEY_SECRET)
    findAddresses.mockResolvedValue([ADDRESS])
    vi.spyOn(logger, 'warn').mockImplementation(() => {})
    vi.spyOn(logger, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    config.set('journeyToken.secret', originalJourneySecret)
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  const search = (query, headers = JOURNEY_HEADERS) =>
    server.inject({ method: 'GET', url: `/addresses?${query}`, headers })

  test('returns the addresses found for the postcode and building', async () => {
    const { statusCode, result } = await search(
      'postcode=%20aa1%201aa%20&building=%201%20'
    )

    expect(statusCode).toBe(200)
    expect(result).toEqual({ addresses: [ADDRESS] })
    expect(findAddresses).toHaveBeenCalledWith({
      postcode: 'aa1 1aa',
      building: '1'
    })
  })

  test('searches by postcode alone', async () => {
    const { statusCode } = await search('postcode=AA11AA')

    expect(statusCode).toBe(200)
    expect(findAddresses).toHaveBeenCalledWith({ postcode: 'AA11AA' })
  })

  test.each([
    ['no postcode', ''],
    ['a postcode that is not a UK postcode', 'postcode=NOT-A-POSTCODE'],
    [
      'a building over 100 characters',
      `postcode=AA1+1AA&building=${'b'.repeat(101)}`
    ],
    ['an unknown parameter', 'postcode=AA1+1AA&uprn=123']
  ])('refuses %s', async (_name, query) => {
    const { statusCode, result } = await search(query)

    expect(statusCode).toBe(400)
    expect(result.code).toBe('VALIDATION_ERROR')
    expect(findAddresses).not.toHaveBeenCalled()
  })

  test('logs which field was invalid, not what was entered', async () => {
    await search('postcode=ZZ99-SECRET')

    expect(logger.warn).toHaveBeenCalledWith(
      { validation: [{ field: 'postcode', type: 'string.pattern.base' }] },
      'Invalid address search request'
    )
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('ZZ99')
  })

  test.each([
    ['no journey token', {}],
    [
      'a journey token signed with another secret',
      { 'x-journey-token': 'journey-1.0000' }
    ]
  ])('refuses a request with %s', async (_name, headers) => {
    const { statusCode, result } = await search('postcode=AA1+1AA', headers)

    expect(statusCode).toBe(401)
    expect(result.code).toBe('JOURNEY_TOKEN_INVALID')
    expect(findAddresses).not.toHaveBeenCalled()
  })

  test('refuses every request when no journey token secret is set', async () => {
    config.set('journeyToken.secret', '')

    const { statusCode, result } = await search('postcode=AA1+1AA')

    expect(statusCode).toBe(503)
    expect(result.code).toBe('SERVICE_NOT_CONFIGURED')
  })

  test('returns a 502 and logs the error when the address search fails', async () => {
    const failure = new Error('Could not load credentials from any providers')
    findAddresses.mockRejectedValue(failure)

    const { statusCode, result } = await search('postcode=AA1+1AA')

    expect(statusCode).toBe(502)
    expect(result.code).toBe('ADDRESS_SEARCH_FAILED')
    expect(result.message).toBe('The address search failed')
    expect(logger.error).toHaveBeenCalledWith(failure, 'Address search failed')
  })
})
