import { fetch } from 'undici'

import { config } from '#/config.js'
import {
  clearAddressServiceToken,
  getAddressServiceToken
} from './access-token.js'

const TIMEOUT_MS = 5000
const HTTP_UNAUTHORIZED = 401

function buildUrl(path, searchParams) {
  const baseUrl = config.get('addressService.baseUrl')
  if (!baseUrl) {
    throw new Error(
      'Address service is not configured: set ADDRESS_SERVICE_BASE_URL'
    )
  }
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const url = new URL(path.replace(/^\/+/, ''), base)
  for (const [name, value] of Object.entries(searchParams)) {
    url.searchParams.set(name, value)
  }
  return url
}

async function send(url) {
  return fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${await getAddressServiceToken()}`
    },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
}

export async function getFromAddressService(path, searchParams = {}) {
  const url = buildUrl(path, searchParams)

  let response = await send(url)
  if (response.status === HTTP_UNAUTHORIZED) {
    clearAddressServiceToken()
    response = await send(url)
  }
  if (!response.ok) {
    throw new Error(
      `Address service GET ${url.pathname} returned status ${response.status}`
    )
  }
  return response.json()
}
