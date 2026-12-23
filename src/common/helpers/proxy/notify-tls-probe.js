import net from 'node:net'
import tls from 'node:tls'
import { fetch } from 'undici'

import { createLogger } from '../logging/logger.js'
import { config } from '#/config.js'

const logger = createLogger()

const NOTIFY_HOST = 'api.notifications.service.gov.uk'
const TIMEOUT_MS = 5000
const DEFAULT_PROXY_PORT = 80

// Temporary diagnostic for the Notify EPROTO failure. Each variant opens a
// CONNECT tunnel through the proxy and does a TLS handshake with Notify, so the
// logs show which settings get through. It sends no email and uses no API key.
const VARIANTS = [
  { name: 'node-default', options: { ecdhCurve: 'auto' } },
  {
    name: 'classic-groups',
    options: { ecdhCurve: 'X25519:prime256v1:secp384r1' }
  },
  { name: 'prime256v1-only', options: { ecdhCurve: 'prime256v1' } },
  { name: 'tls-1.2-max', options: { maxVersion: 'TLSv1.2' } }
]

function describeError(error) {
  const cause = error.cause
    ? ` cause=${error.cause.code ?? error.cause.message}`
    : ''
  return `${error.code ?? 'none'} ${error.message}${cause}`
}

// Resolves with a socket tunnelled to Notify, or rejects with the proxy's reply.
function openTunnel({ hostname, port }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port) || DEFAULT_PROXY_PORT, hostname)

    socket.setTimeout(TIMEOUT_MS, () =>
      socket.destroy(new Error('timed out waiting for the proxy'))
    )
    socket.once('error', reject)
    socket.once('data', (data) => {
      const statusLine = data.toString().split('\r\n')[0]

      if (!/^HTTP\/\d\.\d 200/.test(statusLine)) {
        socket.destroy()
        reject(new Error(`proxy refused the tunnel: ${statusLine}`))
        return
      }

      socket.setTimeout(0)
      socket.removeListener('error', reject)
      resolve(socket)
    })
    socket.write(
      `CONNECT ${NOTIFY_HOST}:443 HTTP/1.1\r\nHost: ${NOTIFY_HOST}:443\r\n\r\n`
    )
  })
}

function handshake(socket, options) {
  return new Promise((resolve, reject) => {
    const secureSocket = tls.connect(
      { socket, servername: NOTIFY_HOST, ...options },
      () => resolve(secureSocket)
    )

    secureSocket.setTimeout(TIMEOUT_MS, () =>
      secureSocket.destroy(new Error('TLS handshake timed out'))
    )
    secureSocket.once('error', reject)
  })
}

async function probeTls(proxy, { name, options }) {
  let socket

  try {
    socket = await openTunnel(proxy)
    const secureSocket = await handshake(socket, options)
    const result = {
      variant: name,
      ok: true,
      protocol: secureSocket.getProtocol(),
      cipher: secureSocket.getCipher().name,
      authorized: secureSocket.authorized
    }
    logger.info(
      result,
      `Notify TLS probe ${name}: ok ${result.protocol} ${result.cipher}`
    )
    secureSocket.destroy()
  } catch (error) {
    logger.warn(
      { variant: name, ok: false, code: error.code, reason: error.message },
      `Notify TLS probe ${name}: failed ${describeError(error)}`
    )
    socket?.destroy()
  }
}

// The same call the app would make with fetch, through the global proxy.
async function probeFetch() {
  try {
    const response = await fetch(`https://${NOTIFY_HOST}/`, {
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    await response.body?.cancel()
    logger.info(
      { variant: 'undici-fetch', ok: true, status: response.status },
      `Notify TLS probe undici-fetch: ok status=${response.status}`
    )
  } catch (error) {
    logger.warn(
      { variant: 'undici-fetch', ok: false, code: error.code },
      `Notify TLS probe undici-fetch: failed ${describeError(error)}`
    )
  }
}

export async function runNotifyTlsProbe() {
  if (!config.get('notifyTlsProbe')) {
    return
  }

  const proxyUrl = config.get('httpProxy')

  if (!proxyUrl) {
    logger.warn('Notify TLS probe skipped: no HTTP_PROXY set')
    return
  }

  const proxy = new URL(proxyUrl)
  logger.info(
    `Notify TLS probe starting via proxy ${proxy.hostname}:${proxy.port}`
  )

  for (const variant of VARIANTS) {
    await probeTls(proxy, variant)
  }

  await probeFetch()
  logger.info('Notify TLS probe finished')
}
