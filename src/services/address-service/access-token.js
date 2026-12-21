import { GetWebIdentityTokenCommand, STSClient } from '@aws-sdk/client-sts'
import { decodeJwt } from 'jose'
import { fetch } from 'undici'

import { config } from '#/config.js'
import { createLogger } from '#/common/helpers/logging/logger.js'

const AWS_TOKEN_AUDIENCE = 'api://AzureADTokenExchange'
const AWS_TOKEN_SIGNING_ALGORITHM = 'RS256'
const CLIENT_ASSERTION_TYPE =
  'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const TIMEOUT_MS = 5000
const EXPIRY_MARGIN_MS = 5 * 60 * 1000
const MILLISECONDS_PER_SECOND = 1000

const logger = createLogger()

let stsClient
let cachedToken = null
let pendingToken = null

function entraSettings() {
  const { tenantId, clientId, scope } = config.get('addressService')
  if (!tenantId || !clientId || !scope) {
    throw new Error(
      'Address service auth is not configured: set ADDRESS_SERVICE_TENANT_ID, ADDRESS_SERVICE_CLIENT_ID and ADDRESS_SERVICE_SCOPE'
    )
  }
  return { tenantId, clientId, scope }
}

async function getAwsWebIdentityToken() {
  stsClient ??= new STSClient({ region: config.get('awsRegion') })
  const { WebIdentityToken } = await stsClient.send(
    new GetWebIdentityTokenCommand({
      Audience: [AWS_TOKEN_AUDIENCE],
      SigningAlgorithm: AWS_TOKEN_SIGNING_ALGORITHM
    })
  )
  if (!WebIdentityToken) {
    throw new Error('AWS STS GetWebIdentityToken returned no token')
  }
  return WebIdentityToken
}

function tokenClaims(accessToken) {
  try {
    const { aud, appid, azp } = decodeJwt(accessToken)
    return { audience: aud, clientId: appid ?? azp }
  } catch {
    return {}
  }
}

async function requestEntraToken() {
  const { tenantId, clientId, scope } = entraSettings()
  const awsToken = await getAwsWebIdentityToken()

  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_assertion_type: CLIENT_ASSERTION_TYPE,
        client_assertion: awsToken,
        scope
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    }
  )
  const body = await response.json().catch(() => ({}))

  if (!response.ok) {
    const codes = Array.isArray(body.error_codes)
      ? body.error_codes.map((code) => `AADSTS${code}`).join(', ')
      : 'none'
    throw new Error(
      `Entra token request failed with status ${response.status} (error: ${body.error ?? 'unknown'}, codes: ${codes})`
    )
  }
  if (
    typeof body.access_token !== 'string' ||
    typeof body.expires_in !== 'number'
  ) {
    throw new Error(
      'Entra token response is missing access_token or expires_in'
    )
  }

  logger.info(
    { ...tokenClaims(body.access_token), expiresInSeconds: body.expires_in },
    'Address service token obtained'
  )

  return {
    accessToken: body.access_token,
    expiresAt: Date.now() + body.expires_in * MILLISECONDS_PER_SECOND
  }
}

export async function getAddressServiceToken() {
  if (cachedToken && Date.now() < cachedToken.expiresAt - EXPIRY_MARGIN_MS) {
    return cachedToken.accessToken
  }
  pendingToken ??= requestEntraToken()
    .then((token) => {
      cachedToken = token
      return token.accessToken
    })
    .finally(() => {
      pendingToken = null
    })
  return pendingToken
}

export function clearAddressServiceToken() {
  cachedToken = null
}
