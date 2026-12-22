import { SignJWT } from 'jose'

const { mockSend, testEnv } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  testEnv: {
    ADDRESS_SERVICE_TENANT_ID: 'tenant-id',
    ADDRESS_SERVICE_CLIENT_ID: 'client-id',
    ADDRESS_SERVICE_SCOPE: 'api://address-service/.default'
  }
}))

vi.mock('@aws-sdk/client-sts', () => ({
  STSClient: vi.fn(function () {
    return { send: mockSend }
  }),
  GetWebIdentityTokenCommand: vi.fn(function (input) {
    this.input = input
  })
}))

vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal()),
  fetch: vi.fn()
}))

const TOKEN_URL =
  'https://login.microsoftonline.com/tenant-id/oauth2/v2.0/token'
const AWS_TOKEN = 'aws-web-identity-token'
const EXPIRES_IN_SECONDS = 3599
const START = new Date('2030-01-01T10:00:00.000Z')

const entraResponse = (status, body) => ({
  ok: status === 200,
  status,
  json: async () => body
})

const tokenResponse = (accessToken) =>
  entraResponse(200, {
    token_type: 'Bearer',
    expires_in: EXPIRES_IN_SECONDS,
    access_token: accessToken
  })

const entraToken = (claims) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode('test-signing-key'))

describe('address service access token', () => {
  let getAddressServiceToken
  let clearAddressServiceToken
  let config
  let fetch
  let info
  let STSClient
  let GetWebIdentityTokenCommand
  let accessToken

  beforeAll(async () => {
    accessToken = await entraToken({
      aud: 'api://address-service',
      appid: 'client-id'
    })
  })

  beforeEach(async () => {
    vi.resetModules()
    Object.assign(process.env, testEnv)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(START)
    ;({ fetch } = await import('undici'))
    ;({ config } = await import('#/config.js'))
    ;({ STSClient, GetWebIdentityTokenCommand } =
      await import('@aws-sdk/client-sts'))
    const { createLogger } = await import('#/common/helpers/logging/logger.js')
    info = vi.spyOn(createLogger(), 'info').mockImplementation(() => {})
    ;({ getAddressServiceToken, clearAddressServiceToken } =
      await import('./access-token.js'))
    mockSend.mockReset().mockResolvedValue({ WebIdentityToken: AWS_TOKEN })
    fetch.mockResolvedValue(tokenResponse(accessToken))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  afterAll(() => {
    for (const name of Object.keys(testEnv)) {
      delete process.env[name]
    }
  })

  const secondsAfterStart = (seconds) =>
    vi.setSystemTime(new Date(START.getTime() + seconds * 1000))

  test('gets an AWS web identity token for Entra from the regional STS endpoint', async () => {
    await getAddressServiceToken()

    expect(STSClient).toHaveBeenCalledWith({ region: 'eu-west-2' })
    expect(GetWebIdentityTokenCommand).toHaveBeenCalledWith({
      Audience: ['api://AzureADTokenExchange'],
      SigningAlgorithm: 'RS256'
    })
  })

  test('exchanges the AWS token for an Entra access token', async () => {
    expect(await getAddressServiceToken()).toBe(accessToken)

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe(TOKEN_URL)
    expect(options).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      redirect: 'error'
    })
    expect(Object.fromEntries(options.body)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'client-id',
      client_assertion_type:
        'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: AWS_TOKEN,
      scope: 'api://address-service/.default'
    })
  })

  test('logs the token audience and client id, never the token', async () => {
    await getAddressServiceToken()

    expect(info).toHaveBeenCalledWith(
      {
        audience: 'api://address-service',
        clientId: 'client-id',
        expiresInSeconds: EXPIRES_IN_SECONDS
      },
      'Address service token obtained'
    )
    expect(JSON.stringify(info.mock.calls)).not.toContain(accessToken)
    expect(JSON.stringify(info.mock.calls)).not.toContain(AWS_TOKEN)
  })

  test('logs the azp claim as the client id when there is no appid', async () => {
    fetch.mockResolvedValue(
      tokenResponse(await entraToken({ aud: 'api://other', azp: 'azp-id' }))
    )

    await getAddressServiceToken()

    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ audience: 'api://other', clientId: 'azp-id' }),
      'Address service token obtained'
    )
  })

  test('logs no claims when the access token is not a JWT', async () => {
    fetch.mockResolvedValue(tokenResponse('opaque-token'))

    expect(await getAddressServiceToken()).toBe('opaque-token')
    expect(info).toHaveBeenCalledWith(
      { expiresInSeconds: EXPIRES_IN_SECONDS },
      'Address service token obtained'
    )
  })

  test('reuses the token until five minutes before it expires', async () => {
    await getAddressServiceToken()

    secondsAfterStart(EXPIRES_IN_SECONDS - 5 * 60 - 1)
    await getAddressServiceToken()
    expect(fetch).toHaveBeenCalledTimes(1)

    secondsAfterStart(EXPIRES_IN_SECONDS - 5 * 60)
    await getAddressServiceToken()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(mockSend).toHaveBeenCalledTimes(2)
  })

  test('shares one exchange between callers asking at the same time', async () => {
    const tokens = await Promise.all([
      getAddressServiceToken(),
      getAddressServiceToken()
    ])

    expect(tokens).toEqual([accessToken, accessToken])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  test('gets a new token once the cached one is cleared', async () => {
    await getAddressServiceToken()
    clearAddressServiceToken()
    await getAddressServiceToken()

    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('tries again on the next call after a failed exchange', async () => {
    fetch.mockRejectedValueOnce(new Error('connect ETIMEDOUT'))

    await expect(getAddressServiceToken()).rejects.toThrow('connect ETIMEDOUT')
    expect(await getAddressServiceToken()).toBe(accessToken)
  })

  test.each([['tenantId'], ['clientId'], ['scope']])(
    'refuses without calling AWS when %s is not set',
    async (setting) => {
      config.set(`addressService.${setting}`, '')

      await expect(getAddressServiceToken()).rejects.toThrow(
        'Address service auth is not configured'
      )
      expect(mockSend).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  test('refuses when STS returns no token', async () => {
    mockSend.mockResolvedValue({})

    await expect(getAddressServiceToken()).rejects.toThrow(
      'AWS STS GetWebIdentityToken returned no token'
    )
    expect(fetch).not.toHaveBeenCalled()
  })

  test('reports the Entra status, error and AADSTS codes when the exchange is rejected', async () => {
    fetch.mockResolvedValue(
      entraResponse(400, {
        error: 'invalid_client',
        error_codes: [70021],
        error_description: 'AADSTS70021: No matching federated identity record'
      })
    )

    await expect(getAddressServiceToken()).rejects.toThrow(
      'Entra token request failed with status 400 (error: invalid_client, codes: AADSTS70021)'
    )
  })

  test('reports a rejected exchange that has no JSON body', async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => {
        throw new SyntaxError('Unexpected token')
      }
    })

    await expect(getAddressServiceToken()).rejects.toThrow(
      'Entra token request failed with status 503 (error: unknown, codes: none)'
    )
  })

  test.each([
    ['no access token', { expires_in: EXPIRES_IN_SECONDS }],
    ['no expiry', { access_token: 'token' }]
  ])('refuses an Entra response with %s', async (_name, body) => {
    fetch.mockResolvedValue(entraResponse(200, body))

    await expect(getAddressServiceToken()).rejects.toThrow(
      'Entra token response is missing access_token or expires_in'
    )
  })
})
