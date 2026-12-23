import tls from 'node:tls'
import { config } from '#/config.js'
import { getGlobalDispatcher, ProxyAgent } from 'undici'
import { setupProxy } from './setup-proxy.js'

describe('setupProxy', () => {
  const defaultEcdhCurve = tls.DEFAULT_ECDH_CURVE

  afterEach(() => {
    config.set('httpProxy', null)
    config.set('tlsEcdhCurve', null)
    tls.DEFAULT_ECDH_CURVE = defaultEcdhCurve
  })

  test('Should leave the TLS key-exchange groups alone when TLS_ECDH_CURVE is not set', () => {
    config.set('tlsEcdhCurve', null)
    setupProxy()

    expect(tls.DEFAULT_ECDH_CURVE).toBe(defaultEcdhCurve)
  })

  test('Should use the TLS key-exchange groups from TLS_ECDH_CURVE', () => {
    config.set('tlsEcdhCurve', 'X25519:prime256v1:secp384r1')
    setupProxy()

    expect(tls.DEFAULT_ECDH_CURVE).toBe('X25519:prime256v1:secp384r1')
  })

  test('Should not setup proxy if the environment variable is not set', () => {
    config.set('httpProxy', null)
    setupProxy()

    expect(global?.GLOBAL_AGENT?.HTTP_PROXY).toBeUndefined()

    const undiciDispatcher = getGlobalDispatcher()

    expect(undiciDispatcher).not.toBeInstanceOf(ProxyAgent)
  })

  test('Should setup proxy if the environment variable is set', () => {
    config.set('httpProxy', 'http://localhost:8080')
    setupProxy()
    expect(global?.GLOBAL_AGENT?.HTTP_PROXY).toBe('http://localhost:8080')
    const undiciDispatcher = getGlobalDispatcher()
    expect(undiciDispatcher).toBeInstanceOf(ProxyAgent)
  })
})
