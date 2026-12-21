import { MongoClient } from 'mongodb'

import { ownsRegistration } from './require-own-registration.js'
import { createRegistrationAccessRepository } from '#/repositories/registration-access.js'

describe('ownsRegistration', () => {
  let client
  let db
  let repository

  beforeAll(async () => {
    client = await MongoClient.connect(process.env.MONGO_URI)
    db = client.db('require-own-registration-test')
    repository = createRegistrationAccessRepository({ db })
  })

  beforeEach(async () => {
    await db.dropDatabase()
  })

  afterAll(async () => {
    await db.dropDatabase()
    await client.close()
  })

  function requestWith(credentials) {
    return { auth: { credentials }, db }
  }

  const future = new Date(Date.now() + 30 * 60 * 1000)

  test('is true when the token reference matches and a grant exists', async () => {
    await repository.grant({
      subject: 'subj-1',
      reference: 'OCR-AAA-001',
      expiresAt: future
    })
    const request = requestWith({
      subject: 'subj-1',
      registrationReference: 'OCR-AAA-001'
    })

    await expect(ownsRegistration(request, 'OCR-AAA-001')).resolves.toBe(true)
  })

  test('is false when the token reference does not match', async () => {
    await repository.grant({
      subject: 'subj-1',
      reference: 'OCR-AAA-001',
      expiresAt: future
    })
    const request = requestWith({
      subject: 'subj-1',
      registrationReference: 'OCR-AAA-001'
    })

    await expect(ownsRegistration(request, 'OCR-BBB-002')).resolves.toBe(false)
  })

  test('is false when the persisted grant is missing, even if the token claims it', async () => {
    // No grant() call — simulates a revoked/stale grant still named in an
    // unexpired token.
    const request = requestWith({
      subject: 'subj-1',
      registrationReference: 'OCR-AAA-001'
    })

    await expect(ownsRegistration(request, 'OCR-AAA-001')).resolves.toBe(false)
  })

  test('is false when the grant has expired, even though the token has not', async () => {
    await repository.grant({
      subject: 'subj-1',
      reference: 'OCR-AAA-001',
      grantedAt: new Date('2024-01-01T00:00:00Z'),
      expiresAt: new Date('2024-01-01T00:30:00Z')
    })
    const request = requestWith({
      subject: 'subj-1',
      registrationReference: 'OCR-AAA-001'
    })

    await expect(ownsRegistration(request, 'OCR-AAA-001')).resolves.toBe(false)
  })

  test('is false when the grant has been revoked (e.g. contact-email change)', async () => {
    await repository.grant({
      subject: 'subj-1',
      reference: 'OCR-AAA-001',
      expiresAt: future
    })
    await repository.revokeAllForReference('OCR-AAA-001')
    const request = requestWith({
      subject: 'subj-1',
      registrationReference: 'OCR-AAA-001'
    })

    await expect(ownsRegistration(request, 'OCR-AAA-001')).resolves.toBe(false)
  })
})
