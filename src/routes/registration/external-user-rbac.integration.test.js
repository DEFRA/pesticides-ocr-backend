import { randomBytes } from 'node:crypto'

import { SignJWT } from 'jose'
import { Collection } from 'mongodb'

import {
  EMAIL_VERIFICATIONS_COLLECTION,
  OCR_REGISTRATION_COLLECTION,
  OCR_REGISTRATION_HISTORY_COLLECTION,
  REGISTRATION_ACCESS_COLLECTION
} from '#/common/constants/collections.js'
import { ACTOR_TYPE } from '#/common/constants/actors.js'
import {
  HISTORY_OPERATION,
  MAX_REASON_LENGTH
} from '#/common/constants/history.js'
import { addSeconds } from '#/common/helpers/time.js'
import { CASE_OFFICER_ROLE } from '#/common/constants/roles.js'
import { createRegistrationAccessRepository } from '#/repositories/registration-access.js'
import { issueExternalAccessToken } from '#/services/external-user/access-token.js'
import { hashLinkToken } from '#/services/email-verification/link-token.js'
import { STATUS } from '#/services/email-verification/verification-records.js'
import {
  CONTACT_EMAIL,
  JOURNEY,
  JOURNEY_SECRET,
  journeyToken,
  validRegistrationPayload
} from '#/routes/registration/registration.fixtures.js'

const OFFICER_SUBJECT = 'officer-1'

// The API runs in mock auth mode under test (ENVIRONMENT defaults to local),
// so tokens are decoded but not signature-verified.
function mockOfficerToken() {
  return new SignJWT({ name: 'Test Officer', roles: [CASE_OFFICER_ROLE] })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(OFFICER_SUBJECT)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode('mock-not-verified'))
}

const HASH_SECRET = 'hash-test-secret'
const EXTERNAL_SECRET = 'external-user-test-secret'
const SECONDS_PER_DAY = 86400

// Inserts a PENDING verification record with a known raw token (hashed, as the
// request-link flow would store it), so the real /email-verifications/verify
// route can be exercised end-to-end rather than stubbed.
async function seedPendingVerification(
  db,
  { journeyId = JOURNEY, email = CONTACT_EMAIL } = {}
) {
  const token = randomBytes(32).toString('base64url')
  const now = new Date()
  await db.collection(EMAIL_VERIFICATIONS_COLLECTION).insertOne({
    journeyId,
    email,
    tokenHash: hashLinkToken(token),
    status: STATUS.PENDING,
    createdAt: now,
    expiresAt: addSeconds(now, 900),
    verifiedAt: null,
    supersededAt: null,
    purgeAt: addSeconds(now, SECONDS_PER_DAY)
  })
  return token
}

describe('External user RBAC: end-to-end flow', () => {
  let server
  let config
  let registrations
  let originalSettings
  let originalJourneySecret
  let originalExternalSecret

  beforeAll(async () => {
    const [{ createServer }, configModule] = await Promise.all([
      import('#/server.js'),
      import('#/config.js')
    ])
    config = configModule.config
    originalSettings = structuredClone(config.get('emailVerification'))
    originalJourneySecret = config.get('journeyToken.secret')
    originalExternalSecret = config.get('externalUser.tokenSecret')
    server = await createServer()
    await server.initialize()
    registrations = server.db.collection(OCR_REGISTRATION_COLLECTION)
  })

  beforeEach(() => {
    config.set('emailVerification', {
      ...structuredClone(originalSettings),
      hashSecret: HASH_SECRET,
      linkBaseUrl: 'https://ocr.example.gov.uk',
      requiredForRegistration: false
    })
    config.set('journeyToken.secret', JOURNEY_SECRET)
    config.set('externalUser.tokenSecret', EXTERNAL_SECRET)
  })

  afterEach(async () => {
    config.set('emailVerification', originalSettings)
    config.set('journeyToken.secret', originalJourneySecret)
    config.set('externalUser.tokenSecret', originalExternalSecret)
    await server.db.collection(EMAIL_VERIFICATIONS_COLLECTION).deleteMany({})
    await server.db.collection(REGISTRATION_ACCESS_COLLECTION).deleteMany({})
    await registrations.deleteMany({})
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  async function submitRegistration(payload = validRegistrationPayload) {
    const response = await server.inject({
      method: 'POST',
      url: '/register',
      payload
    })
    expect(response.statusCode).toBe(201)
    return JSON.parse(response.payload).reference
  }

  async function verifyForReference(reference) {
    const token = await seedPendingVerification(server.db)
    const response = await server.inject({
      method: 'POST',
      url: '/email-verifications/verify',
      headers: { 'x-journey-token': journeyToken(JOURNEY) },
      payload: { token, reference }
    })
    expect(response.statusCode).toBe(200)
    const body = JSON.parse(response.payload)
    expect(body.externalAccessToken).toBeTypeOf('string')
    return body.externalAccessToken
  }

  const postVerify = (token, reference) =>
    server.inject({
      method: 'POST',
      url: '/email-verifications/verify',
      headers: { 'x-journey-token': journeyToken(JOURNEY) },
      payload: { token, reference }
    })

  const linkStatus = async (token) =>
    (
      await server.db
        .collection(EMAIL_VERIFICATIONS_COLLECTION)
        .findOne({ tokenHash: hashLinkToken(token) })
    ).status

  test('a denied reference leaves the link pending, then the same link works with the right reference', async () => {
    const reference = await submitRegistration()
    const otherReference = await submitRegistration({
      ...validRegistrationPayload,
      primaryContact: {
        ...validRegistrationPayload.primaryContact,
        contactEmail: 'someone.else@example.com'
      }
    })
    const token = await seedPendingVerification(server.db)

    const denied = await postVerify(token, otherReference)
    expect(denied.statusCode).toBe(403)
    expect(await linkStatus(token)).toBe(STATUS.PENDING)

    const retry = await postVerify(token, reference)
    expect(retry.statusCode).toBe(200)
    expect(JSON.parse(retry.payload).externalAccessToken).toBeTypeOf('string')
    expect(await linkStatus(token)).toBe(STATUS.VERIFIED)
  })

  test('a non-existent reference gets the same 403 and the link still works afterwards', async () => {
    const reference = await submitRegistration()
    const token = await seedPendingVerification(server.db)

    const missing = await postVerify(token, 'PPP-NO0-NE0')
    expect(missing.statusCode).toBe(403)
    expect(await linkStatus(token)).toBe(STATUS.PENDING)

    const retry = await postVerify(token, reference)
    expect(retry.statusCode).toBe(200)
  })

  test('a failure creating the grant leaves the link pending and creates no access', async () => {
    const reference = await submitRegistration()
    const token = await seedPendingVerification(server.db)
    const grantSpy = vi
      .spyOn(Collection.prototype, 'updateOne')
      .mockRejectedValueOnce(new Error('transient database failure'))

    const failed = await postVerify(token, reference)
    grantSpy.mockRestore()

    expect(failed.statusCode).toBe(500)
    expect(await linkStatus(token)).toBe(STATUS.PENDING)
    expect(
      await server.db
        .collection(REGISTRATION_ACCESS_COLLECTION)
        .countDocuments({})
    ).toBe(0)

    const retry = await postVerify(token, reference)
    expect(retry.statusCode).toBe(200)
  })

  test('full flow: register, verify for the reference, view and edit own registration', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` }
    })
    expect(getResponse.statusCode).toBe(200)
    expect(JSON.parse(getResponse.payload)).toMatchObject({
      reference,
      businessName: 'Company 1'
    })

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessName: 'Updated Company Name' }
    })
    expect(patchResponse.statusCode).toBe(200)
    expect(JSON.parse(patchResponse.payload)).toMatchObject({
      businessName: 'Updated Company Name',
      version: 2
    })
  })

  test('cross-record access is denied with no data leakage', async () => {
    const ownReference = await submitRegistration()
    const otherReference = await submitRegistration()
    const accessToken = await verifyForReference(ownReference)

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${otherReference}`,
      headers: { authorization: `Bearer ${accessToken}` }
    })
    expect(getResponse.statusCode).toBe(403)
    expect(getResponse.payload).not.toContain('businessName')
    expect(getResponse.payload).not.toContain(otherReference)

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${otherReference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessName: 'Hijacked' }
    })
    expect(patchResponse.statusCode).toBe(403)
  })

  test('no token at all is rejected with 401', async () => {
    const reference = await submitRegistration()

    const response = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`
    })
    expect(response.statusCode).toBe(401)
  })

  test('an expired/invalid token is rejected with 401, not 403', async () => {
    const reference = await submitRegistration()

    const response = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`,
      headers: { authorization: 'Bearer not-a-real-token' }
    })
    expect(response.statusCode).toBe(401)
  })

  test.each([
    ['GET', (reference) => `/search?reference=${reference}`],
    ['GET', (reference) => `/export?reference=${reference}`],
    ['GET', (reference) => `/registrations/${reference}/history`],
    ['DELETE', (reference) => `/registrations/${reference}`],
    ['GET', () => '/metrics/journeys'],
    ['GET', () => '/whoami']
  ])(
    'an external-user token cannot reach the staff route %s %s',
    async (method, url) => {
      const reference = await submitRegistration()
      const accessToken = await verifyForReference(reference)

      const response = await server.inject({
        method,
        url: url(reference),
        headers: { authorization: `Bearer ${accessToken}` }
      })
      expect([401, 403]).toContain(response.statusCode)
      expect(
        await registrations.findOne({ reference, isDeleted: { $ne: true } })
      ).toMatchObject({ reference })
    }
  )

  // AC6 (completion ticket, default decision): changing the contact email
  // revokes every existing grant on the registration, so a token issued
  // before the change stops working immediately, and the applicant must
  // re-verify (as the new email) to regain access.
  test('changing the contact email revokes existing access; the old token stops working', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        version: 1,
        primaryContact: {
          contactName: 'Jonny Pesticide',
          contactTelephone: '01234567890',
          contactEmail: 'new-address@example.com'
        }
      }
    })
    expect(patchResponse.statusCode).toBe(200)

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` }
    })
    expect(getResponse.statusCode).toBe(403)
  })

  // Shared route: a case officer (entra-bearer) can also reach GET/PATCH, via
  // requireSharedAccess + authorise()'s internal branch (requireInternalPermission).
  test('a case officer can view and edit a registration via the shared route', async () => {
    const reference = await submitRegistration()
    const officerToken = await mockOfficerToken()

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${officerToken}` }
    })
    expect(getResponse.statusCode).toBe(200)
    expect(JSON.parse(getResponse.payload)).toMatchObject({ reference })

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${officerToken}` },
      payload: { version: 1, businessName: 'Officer Updated Name' }
    })
    expect(patchResponse.statusCode).toBe(200)
    expect(JSON.parse(patchResponse.payload)).toMatchObject({
      businessName: 'Officer Updated Name',
      version: 2
    })
  })

  describe('PATCH reason and validation', () => {
    const REASON = 'Corrected business name'

    async function officerPatch(reference, payload) {
      return server.inject({
        method: 'PATCH',
        url: `/registrations/${reference}`,
        headers: { authorization: `Bearer ${await mockOfficerToken()}` },
        payload
      })
    }

    const updateEntryOf = (reference) =>
      server.db
        .collection(OCR_REGISTRATION_HISTORY_COLLECTION)
        .findOne(
          { reference, operation: HISTORY_OPERATION.UPDATE },
          { projection: { _id: 0 } }
        )

    test('records the trimmed reason and the case officer in the update history entry', async () => {
      const reference = await submitRegistration()

      const response = await officerPatch(reference, {
        version: 1,
        reason: `  ${REASON}  `,
        businessName: 'Officer Updated Name'
      })

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload)).not.toHaveProperty('reason')
      expect(await updateEntryOf(reference)).toMatchObject({
        version: 2,
        by: { type: ACTOR_TYPE.CASE_OFFICER, id: OFFICER_SUBJECT },
        reason: REASON,
        snapshot: { businessName: 'Officer Updated Name', version: 2 }
      })
    })

    test('records the reason and the external user in the update history entry', async () => {
      const reference = await submitRegistration()
      const accessToken = await verifyForReference(reference)

      const response = await server.inject({
        method: 'PATCH',
        url: `/registrations/${reference}`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {
          version: 1,
          reason: REASON,
          businessName: 'Applicant Updated Name'
        }
      })

      expect(response.statusCode).toBe(200)
      expect(await updateEntryOf(reference)).toMatchObject({
        version: 2,
        by: { type: ACTOR_TYPE.EXTERNAL_USER },
        reason: REASON
      })
    })

    test.each([
      ['no reason', {}],
      ['an empty reason', { reason: '' }],
      ['a blank reason', { reason: '   ' }]
    ])('200 with %s, recording none', async (_label, body) => {
      const reference = await submitRegistration()

      const response = await officerPatch(reference, {
        version: 1,
        businessName: 'Officer Updated Name',
        ...body
      })

      expect(response.statusCode).toBe(200)
      expect(await updateEntryOf(reference)).not.toHaveProperty('reason')
    })

    test.each([
      [
        'a reason with no field to change',
        { reason: REASON },
        'At least one field must be changed'
      ],
      [
        'a reason over the maximum length',
        {
          reason: 'x'.repeat(MAX_REASON_LENGTH + 1),
          businessName: 'Officer Updated Name'
        },
        `"reason" length must be less than or equal to ${MAX_REASON_LENGTH} characters long`
      ]
    ])('400 for %s, changing nothing', async (_label, body, message) => {
      const reference = await submitRegistration()

      const response = await officerPatch(reference, { version: 1, ...body })

      expect(response.statusCode).toBe(400)
      expect(JSON.parse(response.payload).message).toContain(message)
      expect(await registrations.findOne({ reference })).toMatchObject({
        version: 1
      })
      expect(await updateEntryOf(reference)).toBeNull()
    })

    // System-managed fields, dotted keys and badly formed values never reach
    // the repository: the registration and its history stay unchanged.
    test.each([
      ['reference', { reference: 'PPP-ZZZ-999' }],
      ['createdAt', { createdAt: '2026-01-01T00:00:00.000Z' }],
      ['createdBy', { createdBy: { type: ACTOR_TYPE.APPLICANT } }],
      ['updatedAt', { updatedAt: '2026-01-01T00:00:00.000Z' }],
      ['updatedBy', { updatedBy: { type: ACTOR_TYPE.CASE_OFFICER } }],
      ['isDeleted', { isDeleted: true }],
      ['deletedAt', { deletedAt: '2026-01-01T00:00:00.000Z' }],
      ['deletedBy', { deletedBy: { type: ACTOR_TYPE.CASE_OFFICER } }],
      ['history metadata', { history: [] }],
      ['a dotted key', { 'primaryContact.contactEmail': 'new@example.com' }],
      [
        'a badly formed email',
        {
          primaryContact: {
            contactName: 'Jane Doe',
            contactTelephone: '01234567890',
            contactEmail: 'not-an-email'
          }
        }
      ]
    ])('400 for %s, changing nothing', async (_label, body) => {
      const reference = await submitRegistration()

      const response = await officerPatch(reference, {
        version: 1,
        businessName: 'Officer Updated Name',
        ...body
      })

      expect(response.statusCode).toBe(400)
      expect(await registrations.findOne({ reference })).toMatchObject({
        version: 1,
        businessName: validRegistrationPayload.businessName
      })
      expect(await updateEntryOf(reference)).toBeNull()
    })

    test('409 for a stale version, changing nothing and writing no history', async () => {
      const reference = await submitRegistration()
      const first = await officerPatch(reference, {
        version: 1,
        businessName: 'First Update'
      })
      expect(first.statusCode).toBe(200)

      const stale = await officerPatch(reference, {
        version: 1,
        businessName: 'Stale Update'
      })

      expect(stale.statusCode).toBe(409)
      expect(await registrations.findOne({ reference })).toMatchObject({
        version: 2,
        businessName: 'First Update'
      })
      const history = await server.db
        .collection(OCR_REGISTRATION_HISTORY_COLLECTION)
        .find({ reference, operation: HISTORY_OPERATION.UPDATE })
        .toArray()
      expect(history).toHaveLength(1)
      expect(history[0]).toMatchObject({ version: 2 })
    })

    test('404 for a soft-deleted registration, changing nothing and writing no history', async () => {
      const reference = await submitRegistration()
      await registrations.updateOne(
        { reference },
        { $set: { isDeleted: true } }
      )

      const response = await officerPatch(reference, {
        version: 1,
        businessName: 'Edit After Delete'
      })

      expect(response.statusCode).toBe(404)
      expect(await registrations.findOne({ reference })).toMatchObject({
        version: 1,
        businessName: validRegistrationPayload.businessName
      })
      expect(await updateEntryOf(reference)).toBeNull()
    })

    test('400 when version is missing', async () => {
      const reference = await submitRegistration()

      const response = await officerPatch(reference, {
        businessName: 'Officer Updated Name'
      })

      expect(response.statusCode).toBe(400)
      expect(JSON.parse(response.payload).message).toContain(
        'expectedVersion (version) is required'
      )
    })
  })

  // PATCH with a stale `version` must return 409, not silently overwrite.
  test('PATCH with a stale version returns 409 Conflict', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    // Advance the registration to version 2 first.
    const firstPatch = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessName: 'First Update' }
    })
    expect(firstPatch.statusCode).toBe(200)

    // Retry with the now-stale version 1.
    const staleResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessName: 'Stale Update' }
    })
    expect(staleResponse.statusCode).toBe(409)
  })

  // Editing other contact details, or re-sending the same email (even with
  // different casing/whitespace), is not a contact-email change, so it must
  // not revoke access.
  test('editing the contact phone number, or the same email re-cased, keeps access', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        version: 1,
        primaryContact: {
          contactName: 'Jonny Pesticide',
          contactTelephone: '07700900123',
          contactEmail: `  ${CONTACT_EMAIL.toUpperCase()}  `
        }
      }
    })
    expect(patchResponse.statusCode).toBe(200)

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` }
    })
    expect(getResponse.statusCode).toBe(200)
  })

  // PATCH must leave a record POST /register would have accepted: the
  // changes are merged into the stored record and the result validated
  // against the full schema, so cross-field rules still apply.
  test('PATCH rejects a change that breaks a cross-field rule (usingPPPs)', async () => {
    const { usingPPPs: _omitted, ...withoutUsingPPPs } =
      validRegistrationPayload
    const reference = await submitRegistration({
      ...withoutUsingPPPs,
      businessActivities: ['selling']
    })
    const accessToken = await verifyForReference(reference)

    const response = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessActivities: ['using', 'selling'] }
    })
    expect(response.statusCode).toBe(400)
  })

  test('PATCH rejects a change that breaks a cross-field rule (sub-sectors)', async () => {
    const reference = await submitRegistration(validRegistrationPayload)
    const accessToken = await verifyForReference(reference)
    const { agriSubsectors: _omitted, ...usingPPPs } =
      validRegistrationPayload.usingPPPs

    const response = await server.inject({
      method: 'PATCH',
      url: `/registrations/${reference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, usingPPPs }
    })
    expect(response.statusCode).toBe(400)
  })

  // A grant can outlive the registration it names (e.g. deleted or never
  // created) — this should be an internal-inconsistency 404, not a leak.
  test('GET/PATCH return 404 when the token is valid but the registration no longer exists', async () => {
    const missingReference = 'PPP-ZZZ-999'
    const subject = 'missing-reg-subject'
    const accessRepository = createRegistrationAccessRepository({
      db: server.db
    })
    const future = new Date(Date.now() + 30 * 60 * 1000)
    await accessRepository.grant({
      subject,
      reference: missingReference,
      expiresAt: future
    })
    const accessToken = await issueExternalAccessToken({
      subject,
      reference: missingReference
    })

    const getResponse = await server.inject({
      method: 'GET',
      url: `/registrations/${missingReference}`,
      headers: { authorization: `Bearer ${accessToken}` }
    })
    expect(getResponse.statusCode).toBe(404)

    const patchResponse = await server.inject({
      method: 'PATCH',
      url: `/registrations/${missingReference}`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { version: 1, businessName: 'Nope' }
    })
    expect(patchResponse.statusCode).toBe(404)
  })

  // Any error from the transaction that isn't a VersionConflictError or a
  // Boom must be logged and surfaced as a generic 500, never leak internals
  // to the caller.
  test('PATCH returns 500 for an unexpected error from the transaction', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    const original = server.registrations.withTransaction
    server.registrations.withTransaction = vi
      .fn()
      .mockRejectedValue(new Error('unexpected database failure'))

    try {
      const response = await server.inject({
        method: 'PATCH',
        url: `/registrations/${reference}`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { version: 1, businessName: 'Should Fail' }
      })
      expect(response.statusCode).toBe(500)
    } finally {
      server.registrations.withTransaction = original
    }
  })

  // A TypeError from the repository layer (e.g. a guard assertion, or a
  // genuine bug such as reading a property of undefined) indicates a server
  // fault, not a bad caller input — the Joi schema (including .min(2)) has
  // already rejected malformed/empty payloads by this point. It must be
  // logged and surfaced as a generic 500, not mapped to 400, so it is never
  // hidden as a client error or leak an internal message to the caller.
  test('PATCH returns 500 when the transaction throws a TypeError', async () => {
    const reference = await submitRegistration()
    const accessToken = await verifyForReference(reference)

    const original = server.registrations.withTransaction
    server.registrations.withTransaction = vi
      .fn()
      .mockRejectedValue(new TypeError('bad input shape'))

    try {
      const response = await server.inject({
        method: 'PATCH',
        url: `/registrations/${reference}`,
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { version: 1, businessName: 'Should Fail' }
      })
      expect(response.statusCode).toBe(500)
    } finally {
      server.registrations.withTransaction = original
    }
  })
})
