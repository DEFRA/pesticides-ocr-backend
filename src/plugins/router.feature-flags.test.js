import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import Hapi from '@hapi/hapi'

import { auth } from '#/auth/auth.js'
import { FEATURE_FLAG_DEFINITIONS } from '#/feature-flags/definitions.js'
import { featureFlags } from '#/plugins/feature-flags.js'
import { router } from '#/plugins/router.js'

const allOff = Object.fromEntries(
  Object.keys(FEATURE_FLAG_DEFINITIONS).map((name) => [name, false])
)

// The real router with every flag off: each feature's routes must look absent,
// while the always-on routes stay reachable.
describe('router with every feature flag off', () => {
  let server

  beforeAll(async () => {
    server = Hapi.server()
    await server.register([
      auth,
      { plugin: featureFlags, options: { flags: allOff } },
      router
    ])
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test.each([
    ['POST', '/register'],
    ['GET', '/registrations/PPP-ABC-001'],
    ['PATCH', '/registrations/PPP-ABC-001'],
    ['DELETE', '/registrations/PPP-ABC-001'],
    ['GET', '/registrations/PPP-ABC-001/history'],
    ['GET', '/search'],
    ['GET', '/export'],
    ['GET', '/metrics/registrations'],
    ['GET', '/metrics/journey-starts'],
    ['GET', '/metrics/journey-not-eligible'],
    ['GET', '/metrics/journeys'],
    ['POST', '/metrics/journey-starts'],
    ['POST', '/metrics/journey-not-eligible'],
    ['POST', '/metrics/feedback-starts'],
    ['POST', '/metrics/feedback-returns'],
    ['POST', '/email-verifications'],
    ['POST', '/email-verifications/verify'],
    ['GET', '/email-verifications/current'],
    ['GET', '/addresses']
  ])('%s %s returns 404', async (method, url) => {
    const { statusCode } = await server.inject({ method, url })
    expect(statusCode).toBe(404)
  })

  test.each([
    ['GET', '/health'],
    ['GET', '/whoami'],
    ['GET', '/feature-flags']
  ])('%s %s is not gated', async (method, url) => {
    const { statusCode } = await server.inject({ method, url })
    expect(statusCode).not.toBe(404)
  })
})

// GET /registrations/{reference} is shared: applicants load their registration
// to update it, so it must not depend on registerSearch alone.
describe('router with only registrationUpdate on', () => {
  let server

  beforeAll(async () => {
    server = Hapi.server()
    await server.register([
      auth,
      {
        plugin: featureFlags,
        options: { flags: { ...allOff, registrationUpdate: true } }
      },
      router
    ])
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test.each([
    ['GET', '/registrations/PPP-ABC-001'],
    ['PATCH', '/registrations/PPP-ABC-001']
  ])('%s %s is served', async (method, url) => {
    const { statusCode } = await server.inject({ method, url })
    expect(statusCode).not.toBe(404)
  })

  test('GET /search stays gated', async () => {
    const { statusCode } = await server.inject('/search')
    expect(statusCode).toBe(404)
  })
})
