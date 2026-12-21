import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, test, expect, beforeAll, afterAll } from 'vitest'

// Example submissions that between them take every branch of the frontend
// journey. The frontend has an identical copy and checks its journey builds
// each one; see contract/register-examples/README.md.
const EXAMPLES_DIR = fileURLToPath(
  new URL('../../../contract/register-examples', import.meta.url)
)

const EXPECTED_EXAMPLES = [
  '01-selling-only',
  '02-using-standard',
  '03-selling-and-using',
  '04-contractor-applies',
  '05-other-sector',
  '06-newer-sectors',
  '07-forestry-only',
  '08-amenity-only',
  '09-all-subsector-pages',
  '10-other-scheme',
  '11-storage-addresses-and-third-party',
  '12-international-address'
]

const examples = readdirSync(EXAMPLES_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => [
    path.basename(file, '.json'),
    JSON.parse(readFileSync(path.join(EXAMPLES_DIR, file), 'utf8'))
  ])

// Checks the schema accepts each route's answers. The email verification
// gate doesn't depend on the route, so it is turned off here; it has its
// own tests in registration-email-verification.test.js.
describe('POST /register accepts every journey route (contract)', () => {
  let server
  let config
  let originalGate

  beforeAll(async () => {
    // Imported here so config reads the in-memory MONGO_URI.
    const [{ createServer }, configModule] = await Promise.all([
      import('#/server.js'),
      import('#/config.js')
    ])
    config = configModule.config
    originalGate = config.get('emailVerification.requiredForRegistration')
    config.set('emailVerification.requiredForRegistration', false)
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    config.set('emailVerification.requiredForRegistration', originalGate)
    await server.stop({ timeout: 1000 })
  })

  test('has an example for each route', () => {
    expect(examples.map(([name]) => name).sort()).toEqual(EXPECTED_EXAMPLES)
  })

  test.each(examples)('%s returns 201 Created', async (_name, example) => {
    const response = await server.inject({
      method: 'POST',
      url: '/register',
      payload: example.submission
    })

    expect(response.statusCode, response.payload).toBe(201)
    expect(JSON.parse(response.payload).reference).toEqual(expect.any(String))
  })
})
