import { describe, test, expect, vi, beforeEach } from 'vitest'
import { MONGO_DUPLICATE_KEY_ERROR } from '../src/common/constants/mongo.js'
import {
  BUSINESS_ACTIVITY,
  PROFESSIONAL_SECTOR,
  STORAGE_LOCATION,
  STORING,
  WHO_APPLIES
} from '../src/common/constants/registration-answers.js'
import { registrationSchema } from '../src/routes/registration/registration-schema.js'

const { mockCollection, mockClient } = vi.hoisted(() => {
  const mockCollection = {
    createIndex: vi.fn(),
    insertOne: vi.fn()
  }
  const mockDb = { collection: vi.fn().mockReturnValue(mockCollection) }
  const mockClient = {
    connect: vi.fn(),
    db: vi.fn().mockReturnValue(mockDb),
    close: vi.fn()
  }
  return { mockCollection, mockClient }
})

vi.mock('mongodb', () => ({
  MongoClient: vi.fn().mockImplementation(function () {
    return mockClient
  })
}))

const {
  pickRandom,
  pickSubset,
  buildRecord,
  seed,
  parseSeedArgs,
  runCli,
  SEED_MARKER,
  DEFAULT_COUNT
} = await import('./seed.js')

describe('pickRandom', () => {
  test('returns an element from the array', () => {
    const arr = ['a', 'b', 'c']
    expect(arr).toContain(pickRandom(arr))
  })

  test('works with a single-element array', () => {
    expect(pickRandom(['only'])).toBe('only')
  })
})

describe('pickSubset', () => {
  test('returns a non-empty array', () => {
    expect(pickSubset(['a', 'b', 'c']).length).toBeGreaterThan(0)
  })

  test('all elements come from the source array', () => {
    const source = ['use', 'store', 'records']
    const subset = pickSubset(source)
    expect(subset.every((item) => source.includes(item))).toBe(true)
  })

  test('returns the only element for a single-element array', () => {
    expect(pickSubset(['solo'])).toEqual(['solo'])
  })
})

// Enough records that every optional answer turns up many times over.
const SAMPLE_SIZE = 500
const sample = Array.from({ length: SAMPLE_SIZE }, () => buildRecord())
const usingAnswers = sample.flatMap((record) => record.usingPPPs ?? [])

describe('buildRecord', () => {
  test('every record passes the POST /register validation', () => {
    const failures = sample
      .map((record) => registrationSchema.validate(record).error?.message)
      .filter(Boolean)

    expect(failures).toEqual([])
  })

  test('gives using PPPs answers exactly when using PPPs is a business activity', () => {
    for (const record of sample) {
      expect(Boolean(record.usingPPPs)).toBe(
        record.businessActivities.includes(BUSINESS_ACTIVITY.USING)
      )
    }
  })

  test('only gives a contractor when another organisation applies the PPPs', () => {
    for (const answers of usingAnswers) {
      expect(Boolean(answers.contractor)).toBe(
        answers.whoApplies === WHO_APPLIES.CONTRACTOR
      )
    }
  })

  test.each([
    ['agriSubsectors', PROFESSIONAL_SECTOR.AGRICULTURE],
    ['amenitySubsectors', PROFESSIONAL_SECTOR.AMENITY],
    ['hortiSubsectors', PROFESSIONAL_SECTOR.HORTICULTURE]
  ])('only gives %s when its sector is chosen', (subsectors, sector) => {
    for (const answers of usingAnswers) {
      expect(Boolean(answers[subsectors])).toBe(
        answers.professionalSectors.includes(sector)
      )
    }
  })

  test('leaves out member schemes only for amenity without agriculture or horticulture', () => {
    for (const {
      professionalSectors: sectors,
      memberSchemes
    } of usingAnswers) {
      const amenityOnly =
        sectors.includes(PROFESSIONAL_SECTOR.AMENITY) &&
        !sectors.includes(PROFESSIONAL_SECTOR.AGRICULTURE) &&
        !sectors.includes(PROFESSIONAL_SECTOR.HORTICULTURE)

      expect(memberSchemes === undefined).toBe(amenityOnly)
    }
  })

  test('only gives the storage answers the storing answer asks for', () => {
    for (const answers of usingAnswers) {
      const { storing } = answers

      expect(storing.includes(STORING.NONE) && storing.length > 1).toBe(false)
      expect(Boolean(answers.storageLocation)).toBe(
        storing.includes(STORING.OWN)
      )
      expect(Boolean(answers.storageContact)).toBe(
        storing.includes(STORING.THIRD_PARTY)
      )
      expect(Boolean(answers.ownStorageAddresses)).toBe(
        Boolean(
          answers.storageLocation?.includes(STORAGE_LOCATION.ANOTHER_ADDRESS)
        )
      )
    }
  })

  test.each([
    ['a contractor', (answers) => answers.contractor],
    ['member schemes', (answers) => answers.memberSchemes],
    ['own storage addresses', (answers) => answers.ownStorageAddresses],
    ['a storage contact', (answers) => answers.storageContact]
  ])('includes %s in some records', (_name, answerOf) => {
    expect(usingAnswers.some(answerOf)).toBe(true)
  })

  test('includes both UK and international main addresses', () => {
    expect(sample.some(({ address }) => address.internationalAddress)).toBe(
      true
    )
    expect(sample.some(({ address }) => address.addressRegion)).toBe(true)
  })

  test('includes records without using PPPs answers', () => {
    expect(sample.some((record) => !record.usingPPPs)).toBe(true)
  })

  test('leaves out the persisted fields, which are added when it is inserted', () => {
    const record = buildRecord()

    expect(record).not.toHaveProperty('reference')
    expect(record).not.toHaveProperty('submittedAt')
    expect(record).not.toHaveProperty('isSeeded')
  })
})

describe('seed', () => {
  beforeEach(() => {
    mockCollection.createIndex.mockResolvedValue({})
    mockCollection.insertOne.mockResolvedValue({ insertedId: 'abc' })
    mockClient.connect.mockResolvedValue(undefined)
    mockClient.close.mockResolvedValue(undefined)
  })

  test('inserts the specified number of records', async () => {
    await seed(3, 'mongodb://test', 'test-db')
    expect(mockCollection.insertOne).toHaveBeenCalledTimes(3)
  })

  test('each inserted record has a PPP- reference, submittedAt and the seed marker', async () => {
    await seed(2, 'mongodb://test', 'test-db')
    for (const call of mockCollection.insertOne.mock.calls) {
      expect(call[0].reference).toMatch(/^PPP-[A-Z0-9]{3}-[A-Z0-9]{3}$/)
      expect(call[0].submittedAt).toBeInstanceOf(Date)
      expect(call[0].isSeeded).toBe(true)
    }
  })

  test('creates the reference unique index on startup', async () => {
    await seed(1, 'mongodb://test', 'test-db')
    expect(mockCollection.createIndex).toHaveBeenCalledWith(
      { reference: 1 },
      { unique: true }
    )
  })

  test('logs each inserted reference', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await seed(2, 'mongodb://test', 'test-db')
    expect(console.log).toHaveBeenCalledTimes(3) // 2 inserts + 1 done
    vi.restoreAllMocks()
  })

  test('logs done message on completion', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await seed(1, 'mongodb://test', 'test-db')
    const calls = console.log.mock.calls.map((c) => c[0])
    expect(calls.some((m) => m.includes('Done'))).toBe(true)
    vi.restoreAllMocks()
  })

  test('retries silently on reference field duplicate key error', async () => {
    mockCollection.insertOne
      .mockRejectedValueOnce({
        code: MONGO_DUPLICATE_KEY_ERROR,
        keyPattern: { reference: 1 }
      })
      .mockResolvedValue({ insertedId: 'abc' })

    await seed(1, 'mongodb://test', 'test-db')

    expect(mockCollection.insertOne).toHaveBeenCalledTimes(2)
  })

  test('throws on duplicate key error for a non-reference field', async () => {
    mockCollection.insertOne.mockRejectedValue({
      code: MONGO_DUPLICATE_KEY_ERROR,
      keyPattern: { referenceNumber: 1 }
    })

    await expect(seed(1, 'mongodb://test', 'test-db')).rejects.toMatchObject({
      keyPattern: { referenceNumber: 1 }
    })
  })

  test('throws on non-duplicate MongoDB errors', async () => {
    mockCollection.insertOne.mockRejectedValue(new Error('network failure'))

    await expect(seed(1, 'mongodb://test', 'test-db')).rejects.toThrow(
      'network failure'
    )
  })

  test('closes the client even when an error is thrown', async () => {
    mockCollection.insertOne.mockRejectedValue(new Error('boom'))

    await expect(seed(1, 'mongodb://test', 'test-db')).rejects.toThrow()
    expect(mockClient.close).toHaveBeenCalled()
  })
})

describe('constants', () => {
  test('SEED_MARKER marks a record as seeded', () => {
    expect(SEED_MARKER).toEqual({ isSeeded: true })
  })

  test('DEFAULT_COUNT is 10', () => {
    expect(DEFAULT_COUNT).toBe(10)
  })
})

describe('parseSeedArgs', () => {
  test('returns DEFAULT_COUNT when no --count argument is present', () => {
    expect(parseSeedArgs(['node', 'seed.js'])).toBe(DEFAULT_COUNT)
  })

  test('parses a valid --count argument', () => {
    expect(parseSeedArgs(['node', 'seed.js', '--count=25'])).toBe(25)
  })

  test('returns NaN for a non-numeric --count value', () => {
    expect(parseSeedArgs(['node', 'seed.js', '--count=abc'])).toBeNaN()
  })

  test('returns 0 for --count=0 (treated as invalid by runCli)', () => {
    expect(parseSeedArgs(['node', 'seed.js', '--count=0'])).toBe(0)
  })
})

describe('CLI guard', () => {
  beforeEach(() => {
    mockCollection.createIndex.mockResolvedValue({})
    mockClient.connect.mockResolvedValue(undefined)
    mockClient.close.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('runs seed when invoked with a valid count', async () => {
    mockCollection.insertOne.mockResolvedValue({ insertedId: 'abc' })
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await runCli(['node', 'seed.js', '--count=1'])

    expect(mockCollection.insertOne).toHaveBeenCalledTimes(1)
  })

  test('calls process.exit(1) for invalid count', async () => {
    vi.spyOn(process, 'exit').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await runCli(['node', 'seed.js', '--count=abc'])

    expect(process.exit).toHaveBeenCalledWith(1)
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('--count must be a positive integer')
    )
  })

  test('propagates errors thrown by seed', async () => {
    mockCollection.insertOne.mockRejectedValue(new Error('connection lost'))
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await expect(runCli(['node', 'seed.js', '--count=1'])).rejects.toThrow(
      'connection lost'
    )
  })
})
