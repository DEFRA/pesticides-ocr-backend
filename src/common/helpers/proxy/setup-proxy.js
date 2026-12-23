import tls from 'node:tls'
import { ProxyAgent, setGlobalDispatcher } from 'undici'
import { bootstrap } from 'global-agent'

import { createLogger } from '../logging/logger.js'
import { config } from '#/config.js'

const logger = createLogger()

/**
 * If TLS_ECDH_CURVE is set, use it as the key-exchange groups for every
 * outgoing TLS connection. Node 24 offers a post-quantum group by default,
 * which some proxies and servers reject with a handshake failure.
 */
function setupTlsGroups() {
  const ecdhCurve = config.get('tlsEcdhCurve')

  if (ecdhCurve) {
    tls.DEFAULT_ECDH_CURVE = ecdhCurve
  }
}

/**
 * If HTTP_PROXY is set setupProxy() will enable it globally
 * for a number of http clients.
 * Node Fetch will still need to pass a ProxyAgent in on each call.
 */
export function setupProxy() {
  const proxyUrl = config.get('httpProxy')

  setupTlsGroups()

  // What the container is really running, to read next to a TLS failure.
  logger.info(
    {
      nodeVersion: process.version,
      opensslVersion: process.versions.openssl,
      ecdhCurve: tls.DEFAULT_ECDH_CURVE,
      httpProxySet: Boolean(proxyUrl),
      httpsProxySet: Boolean(process.env.HTTPS_PROXY),
      nodeUseEnvProxy: process.env.NODE_USE_ENV_PROXY ?? null
    },
    'TLS and proxy settings'
  )

  if (proxyUrl) {
    logger.info('setting up global proxies')

    // Undici proxy
    setGlobalDispatcher(new ProxyAgent(proxyUrl))

    // global-agent (axios/request/and others)
    bootstrap()
    global.GLOBAL_AGENT.HTTP_PROXY = proxyUrl
  }
}
