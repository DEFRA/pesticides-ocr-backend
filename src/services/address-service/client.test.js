import { fetch } from 'undici'

import { config } from '#/config.js'
import {
  clearAddressServiceToken,
  getAddressServiceToken
} from './access-token.js'
import { getFromAddressService } from './client.js'

vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal()),
  fetch: vi.fn()
}))

vi.mock('./access-token.js', () => ({
  getAddressServiceToken: vi.fn(),
  clearAddressServiceToken: vi.fn()
}))

const BASE_URL = 'https://apim.test/api/address-lookup/v2.1/'

const response = (status, body = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
})

describe('getFromAddressService', () => {
  let originalBaseUrl

  beforeEach(() => {
    originalBaseUrl = config.get('addressService.baseUrl')
    config.set('addressService.baseUrl', BASE_URL)
    getAddressServiceToken.mockResolvedValue('token-1')
    fetch.mockReset().mockResolvedValue(response(200, { results: [] }))
  })

  afterEach(() => {
    config.set('addressService.baseUrl', originalBaseUrl)
  })

  test('refuses when the base URL is not set', async () => {
    config.set('addressService.baseUrl', '')

    await expect(getFromAddressService('addresses')).rejects.toThrow(
      'Address service is not configured: set ADDRESS_SERVICE_BASE_URL'
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  test('keeps the base URL path when it has no trailing slash', async () => {
    config.set('addressService.baseUrl', BASE_URL.slice(0, -1))

    await getFromAddressService('addresses')

    expect(fetch.mock.calls[0][0].href).toBe(`${BASE_URL}addresses`)
  })

  test('sends a GET for the path under the base URL with the bearer token', async () => {
    const body = await getFromAddressService('/addresses', {
      postcode: 'AA1 1AA'
    })

    expect(body).toEqual({ results: [] })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = fetch.mock.calls[0]
    expect(url.href).toBe(
      'https://apim.test/api/address-lookup/v2.1/addresses?postcode=AA1+1AA'
    )
    expect(options).toMatchObject({
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer token-1'
      },
      redirect: 'error'
    })
    expect(options.headers).not.toHaveProperty('Ocp-Apim-Subscription-Key')
  })

  test('gets a new token and tries once more after a 401', async () => {
    getAddressServiceToken
      .mockResolvedValueOnce('token-1')
      .mockResolvedValueOnce('token-2')
    fetch
      .mockResolvedValueOnce(response(401))
      .mockResolvedValueOnce(response(200, { results: ['found'] }))

    expect(await getFromAddressService('addresses')).toEqual({
      results: ['found']
    })
    expect(clearAddressServiceToken).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer token-2')
  })

  test('throws when the retry after a 401 is refused too', async () => {
    fetch.mockResolvedValue(response(401))

    await expect(getFromAddressService('addresses')).rejects.toThrow(
      'Address service GET /api/address-lookup/v2.1/addresses returned status 401'
    )
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('throws on any other error status without trying again', async () => {
    fetch.mockResolvedValue(response(429))

    await expect(
      getFromAddressService('addresses', { postcode: 'AA1 1AA' })
    ).rejects.toThrow(/returned status 429$/)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(clearAddressServiceToken).not.toHaveBeenCalled()
  })

  test('leaves the query out of its error, so no postcode is logged', async () => {
    fetch.mockResolvedValue(response(500))

    await expect(
      getFromAddressService('addresses', { postcode: 'AA1 1AA' })
    ).rejects.toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('AA1')
      })
    )
  })
})
