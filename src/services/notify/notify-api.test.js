import { createHmac } from 'node:crypto'
import { describe, test, expect, vi, beforeEach } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock('undici', () => ({ fetch: mockFetch }))

const { NotifyApiClient } = await import('./notify-api.js')

const SERVICE_ID = '11111111-2222-3333-4444-555555555555'
const SECRET = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const API_KEY = `my_key-${SERVICE_ID}-${SECRET}`
const PERSONALISATION = { verification_link: 'https://example.test/verify' }

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status })

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString())

let client

beforeEach(() => {
  vi.useRealTimers()
  mockFetch.mockReset()
  client = new NotifyApiClient(API_KEY)
})

describe('sendEmail request', () => {
  beforeEach(() => {
    mockFetch.mockResolvedValue(jsonResponse(201, { id: 'notification-id' }))
  })

  test('posts the template, address and personalisation to the Notify email endpoint', async () => {
    await client.sendEmail('template-id', 'a.b@defra.gov.uk', {
      personalisation: PERSONALISATION
    })

    const [url, options] = mockFetch.mock.calls[0]
    expect(url).toBe(
      'https://api.notifications.service.gov.uk/v2/notifications/email'
    )
    expect(options.method).toBe('POST')
    expect(options.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(options.body)).toEqual({
      template_id: 'template-id',
      email_address: 'a.b@defra.gov.uk',
      personalisation: PERSONALISATION
    })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  test('signs a fresh HS256 token for the service id with the key secret', async () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T10:00:00.000Z') })

    await client.sendEmail('template-id', 'a.b@defra.gov.uk', {
      personalisation: PERSONALISATION
    })

    const [, options] = mockFetch.mock.calls[0]
    const token = options.headers.Authorization.replace('Bearer ', '')
    const [header, payload, signature] = token.split('.')

    expect(decode(header)).toEqual({ typ: 'JWT', alg: 'HS256' })
    expect(decode(payload)).toEqual({
      iss: SERVICE_ID,
      iat: Math.floor(new Date('2030-01-01T10:00:00.000Z').getTime() / 1000)
    })
    expect(signature).toBe(
      createHmac('sha256', SECRET)
        .update(`${header}.${payload}`)
        .digest('base64url')
    )
  })

  test('uses a new token for each request', async () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T10:00:00.000Z') })
    const send = () =>
      client.sendEmail('template-id', 'a.b@defra.gov.uk', {
        personalisation: PERSONALISATION
      })

    await send()
    vi.advanceTimersByTime(5000)
    await send()

    const [first, second] = mockFetch.mock.calls.map(
      ([, options]) => options.headers.Authorization
    )
    expect(first).not.toBe(second)
  })
})

describe('sendEmail result', () => {
  test('resolves with the status and body when Notify accepts the email', async () => {
    mockFetch.mockResolvedValue(jsonResponse(201, { id: 'notification-id' }))

    const response = await client.sendEmail('template-id', 'a.b@defra.gov.uk', {
      personalisation: PERSONALISATION
    })

    expect(response).toEqual({ status: 201, data: { id: 'notification-id' } })
  })

  test('rejects with the status and error list when Notify refuses the email (400)', async () => {
    const errors = [
      { error: 'BadRequestError', message: 'Missing personalisation' }
    ]
    mockFetch.mockResolvedValue(jsonResponse(400, { status_code: 400, errors }))

    const rejection = await client
      .sendEmail('template-id', 'a.b@defra.gov.uk', { personalisation: {} })
      .catch((error) => error)

    expect(rejection.message).toBe('Request failed with status code 400')
    expect(rejection.code).toBe('ERR_BAD_REQUEST')
    expect(rejection.response).toEqual({
      status: 400,
      data: { status_code: 400, errors }
    })
  })

  test('rejects as a bad response when Notify has a server error', async () => {
    mockFetch.mockResolvedValue(
      new Response('<html>Bad gateway</html>', { status: 502 })
    )

    const rejection = await client
      .sendEmail('template-id', 'a.b@defra.gov.uk', { personalisation: {} })
      .catch((error) => error)

    expect(rejection.code).toBe('ERR_BAD_RESPONSE')
    expect(rejection.response).toEqual({ status: 502, data: undefined })
  })

  test('rejects with the underlying reason and code when the request fails to connect', async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(
          new Error('write EPROTO alert handshake failure'),
          {
            code: 'EPROTO'
          }
        )
      })
    )

    const rejection = await client
      .sendEmail('template-id', 'a.b@defra.gov.uk', { personalisation: {} })
      .catch((error) => error)

    expect(rejection.message).toBe('write EPROTO alert handshake failure')
    expect(rejection.code).toBe('EPROTO')
    expect(rejection.response).toBeUndefined()
  })

  test('rejects with the error itself when it has no cause', async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        code: 'ABORT_ERR'
      })
    )

    const rejection = await client
      .sendEmail('template-id', 'a.b@defra.gov.uk', { personalisation: {} })
      .catch((error) => error)

    expect(rejection.message).toBe('The operation was aborted due to timeout')
    expect(rejection.code).toBe('ABORT_ERR')
  })

  test('does not put the address or personalisation in a rejection', async () => {
    mockFetch.mockResolvedValue(jsonResponse(400, { errors: [] }))

    const rejection = await client
      .sendEmail('template-id', 'a.b@defra.gov.uk', {
        personalisation: PERSONALISATION
      })
      .catch((error) => error)

    expect(
      JSON.stringify({ ...rejection, message: rejection.message })
    ).not.toContain('a.b@defra.gov.uk')
    expect(JSON.stringify({ ...rejection })).not.toContain(
      PERSONALISATION.verification_link
    )
  })
})
