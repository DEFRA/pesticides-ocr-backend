import { createHmac } from 'node:crypto'
import { fetch } from 'undici'

const NOTIFY_API_URL = 'https://api.notifications.service.gov.uk'
const REQUEST_TIMEOUT_MS = 10_000
const FIRST_SERVER_ERROR_STATUS = 500

// A Notify key is `<name>-<service id>-<secret>`, the last two being 36-character
// UUIDs. The service id is the JWT issuer and the secret signs the token.
const SECRET_LENGTH = 36
const SERVICE_ID_END = SECRET_LENGTH + 1

const base64Url = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

// Notify wants a fresh HS256 token on every request and accepts it for about
// 30 seconds after `iat`, so there is nothing to cache or refresh.
function createToken(serviceId, secret) {
  const unsigned = [
    base64Url({ typ: 'JWT', alg: 'HS256' }),
    base64Url({ iss: serviceId, iat: Math.floor(Date.now() / 1000) })
  ].join('.')
  const signature = createHmac('sha256', secret)
    .update(unsigned)
    .digest('base64url')

  return `${unsigned}.${signature}`
}

async function readJson(response) {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

// A rejection carries the same fields the Notify client's axios errors did
// (`code`, `response.status`, `response.data.errors`), so callers can read both
// a refusal and a network failure the same way.
function rejection(response, data) {
  return Object.assign(
    new Error(`Request failed with status code ${response.status}`),
    {
      code:
        response.status < FIRST_SERVER_ERROR_STATUS
          ? 'ERR_BAD_REQUEST'
          : 'ERR_BAD_RESPONSE',
      response: { status: response.status, data }
    }
  )
}

// fetch reports a network failure as `TypeError: fetch failed` with the real
// reason (e.g. ECONNRESET, a TLS alert) on `cause`.
function networkFailure(error) {
  return Object.assign(new Error(error.cause?.message ?? error.message), {
    code: error.cause?.code ?? error.code
  })
}

// Sends through undici's fetch, which setupProxy() routes via the CDP proxy.
export class NotifyApiClient {
  constructor(apiKey) {
    this.serviceId = apiKey.slice(
      -(SECRET_LENGTH + SERVICE_ID_END),
      -SERVICE_ID_END
    )
    this.secret = apiKey.slice(-SECRET_LENGTH)
  }

  async sendEmail(templateId, emailAddress, { personalisation }) {
    let response

    try {
      response = await fetch(`${NOTIFY_API_URL}/v2/notifications/email`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${createToken(this.serviceId, this.secret)}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          template_id: templateId,
          email_address: emailAddress,
          personalisation
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch (error) {
      throw networkFailure(error)
    }

    const data = await readJson(response)

    if (!response.ok) {
      throw rejection(response, data)
    }

    return { status: response.status, data }
  }
}
