import { EventEmitter } from 'node:events'
import { describe, test, expect, vi, beforeEach } from 'vitest'

const { mockNet, mockTls, mockFetch, mockLogger, configValues, behaviour } =
  vi.hoisted(() => ({
    mockNet: { connect: vi.fn() },
    mockTls: { connect: vi.fn() },
    mockFetch: vi.fn(),
    mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    configValues: { notifyTlsProbe: true, httpProxy: 'http://localhost:3128' },
    behaviour: {}
  }))

vi.mock('node:net', () => ({ default: mockNet }))
vi.mock('node:tls', () => ({ default: mockTls }))
vi.mock('undici', () => ({ fetch: mockFetch }))
vi.mock('#/config.js', () => ({
  config: { get: (key) => configValues[key] }
}))
vi.mock('#/common/helpers/logging/logger.js', () => ({
  createLogger: () => mockLogger
}))

const { runNotifyTlsProbe } = await import('./notify-tls-probe.js')

class FakeSocket extends EventEmitter {
  setTimeout(_ms, onTimeout) {
    this.onTimeout = onTimeout
  }

  write() {
    if (behaviour.proxyHangs) {
      this.onTimeout()
      return
    }
    queueMicrotask(() => this.emit('data', Buffer.from(behaviour.proxyReply)))
  }

  destroy(error) {
    if (error) {
      this.emit('error', error)
    }
  }
}

function fakeSecureSocket(callback) {
  const secureSocket = new FakeSocket()
  secureSocket.authorized = true
  secureSocket.getProtocol = () => 'TLSv1.3'
  secureSocket.getCipher = () => ({ name: 'TLS_AES_256_GCM_SHA384' })

  queueMicrotask(() => {
    if (behaviour.handshakeError) {
      secureSocket.emit('error', behaviour.handshakeError)
    } else if (behaviour.handshakeHangs) {
      secureSocket.onTimeout()
    } else {
      callback()
    }
  })

  return secureSocket
}

const warnings = () => mockLogger.warn.mock.calls.map(([, message]) => message)
const infos = () => mockLogger.info.mock.calls.map((call) => call.at(-1))

beforeEach(() => {
  vi.clearAllMocks()
  configValues.notifyTlsProbe = true
  configValues.httpProxy = 'http://localhost:3128'
  behaviour.proxyReply = 'HTTP/1.1 200 Connection established\r\n\r\n'
  behaviour.proxyHangs = false
  behaviour.handshakeError = null
  behaviour.handshakeHangs = false
  mockNet.connect.mockImplementation(() => new FakeSocket())
  mockTls.connect.mockImplementation((_options, callback) =>
    fakeSecureSocket(callback)
  )
  mockFetch.mockResolvedValue({ status: 403, body: { cancel: vi.fn() } })
})

describe('runNotifyTlsProbe', () => {
  test('does nothing unless NOTIFY_TLS_PROBE is on', async () => {
    configValues.notifyTlsProbe = false

    await runNotifyTlsProbe()

    expect(mockNet.connect).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  test('skips with a warning when no proxy is set', async () => {
    configValues.httpProxy = null

    await runNotifyTlsProbe()

    expect(mockNet.connect).not.toHaveBeenCalled()
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Notify TLS probe skipped: no HTTP_PROXY set'
    )
  })

  test('tries every TLS variant and the fetch call, and logs each as ok', async () => {
    await runNotifyTlsProbe()

    expect(mockNet.connect).toHaveBeenCalledTimes(4)
    expect(mockNet.connect).toHaveBeenCalledWith(3128, 'localhost')
    expect(
      mockTls.connect.mock.calls.map(([options]) => options.ecdhCurve)
    ).toEqual(['auto', 'X25519:prime256v1:secp384r1', 'prime256v1', undefined])
    expect(mockTls.connect.mock.calls[3][0].maxVersion).toBe('TLSv1.2')
    expect(infos()).toEqual(
      expect.arrayContaining([
        'Notify TLS probe node-default: ok TLSv1.3 TLS_AES_256_GCM_SHA384',
        'Notify TLS probe undici-fetch: ok status=403',
        'Notify TLS probe finished'
      ])
    )
    expect(warnings()).toEqual([])
  })

  test('uses port 80 when the proxy URL has no port', async () => {
    configValues.httpProxy = 'http://proxy.example'

    await runNotifyTlsProbe()

    expect(mockNet.connect).toHaveBeenCalledWith(80, 'proxy.example')
  })

  test('logs the proxy reply when it refuses the tunnel', async () => {
    behaviour.proxyReply = 'HTTP/1.1 403 Forbidden\r\n\r\n'

    await runNotifyTlsProbe()

    expect(mockTls.connect).not.toHaveBeenCalled()
    expect(warnings()[0]).toContain(
      'proxy refused the tunnel: HTTP/1.1 403 Forbidden'
    )
  })

  test('logs a proxy that does not answer', async () => {
    behaviour.proxyHangs = true

    await runNotifyTlsProbe()

    expect(warnings()[0]).toContain('timed out waiting for the proxy')
  })

  test('logs the alert when the TLS handshake is rejected', async () => {
    behaviour.handshakeError = Object.assign(
      new Error('ssl/tls alert handshake failure'),
      { code: 'EPROTO' }
    )

    await runNotifyTlsProbe()

    expect(warnings()[0]).toBe(
      'Notify TLS probe node-default: failed EPROTO ssl/tls alert handshake failure'
    )
  })

  test('logs a handshake that does not finish', async () => {
    behaviour.handshakeHangs = true

    await runNotifyTlsProbe()

    expect(warnings()[0]).toContain('TLS handshake timed out')
  })

  test('logs why the fetch call failed, including its cause', async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNRESET' }
      })
    )

    await runNotifyTlsProbe()

    expect(warnings().at(-1)).toBe(
      'Notify TLS probe undici-fetch: failed none fetch failed cause=ECONNRESET'
    )
  })
})
