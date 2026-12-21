import { describe, test, expect, afterEach } from 'vitest'
import Hapi from '@hapi/hapi'

import { auth } from '#/auth/auth.js'
import { ACTION, requireAccess } from '#/auth/access-policy.js'
import { featureFlags } from '#/plugins/feature-flags.js'
import { getFeatureFlags } from '#/routes/feature-flags/feature-flags.js'

const ok = (_request, h) => h.response({ ok: true })

async function createTestServer(flags, routes) {
  const server = Hapi.server()
  await server.register([auth, { plugin: featureFlags, options: { flags } }])
  server.route(routes)
  await server.initialize()
  return server
}

describe('feature-flags plugin', () => {
  let server

  afterEach(async () => {
    await server?.stop({ timeout: 0 })
    server = undefined
  })

  const gatedRoute = {
    method: 'GET',
    path: '/gated',
    options: { plugins: { featureFlag: 'newThing' } },
    handler: ok
  }

  test('serves a gated route when its flag is on', async () => {
    server = await createTestServer({ newThing: true }, [gatedRoute])
    const { statusCode } = await server.inject('/gated')
    expect(statusCode).toBe(200)
  })

  test('404s a gated route when its flag is off', async () => {
    server = await createTestServer({ newThing: false }, [gatedRoute])
    const { statusCode } = await server.inject('/gated')
    expect(statusCode).toBe(404)
  })

  test('404s a disabled protected route before auth, so it never 401s', async () => {
    server = await createTestServer({ newThing: false }, [
      {
        ...gatedRoute,
        options: { ...gatedRoute.options, auth: requireAccess(ACTION.SEARCH) }
      }
    ])
    const { statusCode } = await server.inject('/gated')
    expect(statusCode).toBe(404)
  })

  const anyOfRoute = {
    ...gatedRoute,
    options: { plugins: { featureFlag: ['newThing', 'otherThing'] } }
  }

  test.each([
    [{ newThing: true, otherThing: false }, 200],
    [{ newThing: false, otherThing: true }, 200],
    [{ newThing: false, otherThing: false }, 404]
  ])(
    'serves a route gated by several flags when any is on (%o)',
    async (flags, expected) => {
      server = await createTestServer(flags, [anyOfRoute])
      const { statusCode } = await server.inject('/gated')
      expect(statusCode).toBe(expected)
    }
  )

  test('fails start-up when a list of flags includes an undeclared one', async () => {
    server = Hapi.server()
    await server.register({
      plugin: featureFlags,
      options: { flags: { newThing: true } }
    })
    server.route({
      ...gatedRoute,
      options: { plugins: { featureFlag: ['newThing', 'typo'] } }
    })
    await expect(server.initialize()).rejects.toThrow(
      'Unknown feature flag "typo"'
    )
  })

  test('fails start-up when a route has an empty list of flags', async () => {
    server = Hapi.server()
    await server.register({
      plugin: featureFlags,
      options: { flags: { newThing: true } }
    })
    server.route({ ...gatedRoute, options: { plugins: { featureFlag: [] } } })
    await expect(server.initialize()).rejects.toThrow(
      'Route GET /gated has an empty feature flag list'
    )
  })

  test('leaves routes without a flag untouched', async () => {
    server = await createTestServer({ newThing: false }, [
      { method: 'GET', path: '/open', handler: ok }
    ])
    const { statusCode } = await server.inject('/open')
    expect(statusCode).toBe(200)
  })

  test('exposes the flags to handlers via request.featureFlags', async () => {
    server = await createTestServer({ newThing: true }, [
      {
        method: 'GET',
        path: '/branch',
        handler: (request, h) =>
          h.response({ newThing: request.featureFlags.isEnabled('newThing') })
      }
    ])
    const { result } = await server.inject('/branch')
    expect(result).toEqual({ newThing: true })
  })

  test('fails start-up when a route references an undeclared flag', async () => {
    server = Hapi.server()
    await server.register({
      plugin: featureFlags,
      options: { flags: { newThing: true } }
    })
    server.route({
      ...gatedRoute,
      options: { plugins: { featureFlag: 'typo' } }
    })
    await expect(server.initialize()).rejects.toThrow(
      'Unknown feature flag "typo"'
    )
  })
})

describe('GET /feature-flags', () => {
  test('publishes every flag value for the frontend', async () => {
    const server = await createTestServer(
      { newThing: true, otherThing: false },
      [getFeatureFlags]
    )
    const { statusCode, result } = await server.inject('/feature-flags')
    expect(statusCode).toBe(200)
    expect(result).toEqual({
      featureFlags: { newThing: true, otherThing: false }
    })
    await server.stop({ timeout: 0 })
  })
})
