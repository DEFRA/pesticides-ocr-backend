/**
 * Seed script — inserts sample registration records into MongoDB.
 * Each record matches the current POST /register schema, uses the same
 * reference prefix as a real submission (PPP-XXX-XXX) and is marked
 * isSeeded: true, so scripts/delete-seed.js can remove every seeded record.
 *
 * Usage:
 *   node --env-file-if-exists=.env scripts/seed.js
 *   node --env-file-if-exists=.env scripts/seed.js --count=20
 */

import { MongoClient } from 'mongodb'
import { randomInt } from 'crypto'
import { fileURLToPath } from 'url'
import {
  ADDRESS_REGIONS,
  AGRI_SUBSECTORS,
  AMENITY_SUBSECTORS,
  BUSINESS_ACTIVITIES,
  BUSINESS_ACTIVITY,
  HORTI_SUBSECTORS,
  MEMBER_SCHEMES,
  PROFESSIONAL_SECTOR,
  PROFESSIONAL_SECTORS,
  STORAGE_LOCATION,
  STORAGE_LOCATIONS,
  STORING,
  USING_QUANTITIES,
  WHO_APPLIES,
  WHO_APPLIES_VALUES
} from '../src/common/constants/registration-answers.js'
import { generateReference } from '../src/services/registration/registration.js'
import { OCR_REGISTRATION_COLLECTION } from '../src/common/constants/collections.js'
import { MONGO_DUPLICATE_KEY_ERROR } from '../src/common/constants/mongo.js'

const MONGO_URI =
  process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/?directConnection=true'
const MONGO_DATABASE = process.env.MONGO_DATABASE ?? 'pesticides-ocr-backend'

// Marks a seeded record, so the seed data can be told apart and removed.
export const SEED_MARKER = Object.freeze({ isSeeded: true })

export const DEFAULT_COUNT = 10

export function parseSeedArgs(argv) {
  const countArg = argv.find((a) => a.startsWith('--count='))?.split('=')[1]
  return countArg ? parseInt(countArg, 10) : DEFAULT_COUNT
}

export function pickRandom(arr) {
  return arr[randomInt(arr.length)]
}

export function pickSubset(arr) {
  const a = [...arr]
  const count = randomInt(1, a.length + 1)
  for (let i = 0; i < count; i++) {
    const j = randomInt(i, a.length)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a.slice(0, count)
}

const chance = (oneIn) => randomInt(oneIn) === 0

const telephone = () => `0${randomInt(1000000000, 9999999999)}`

// Most codes-with-Other answers are codes only; some also carry one Other text.
const withSometimesOther = (codes, other) =>
  chance(5) ? [...codes, other] : codes

export function buildAddress(street = 'Seed Street') {
  return {
    addressLine1: `${randomInt(1, 200)} ${street}`,
    ...(chance(2) && { addressLine2: 'Seed Village' }),
    addressTown: pickRandom(['London', 'York', 'Exeter', 'Chester', 'Ipswich']),
    ...(chance(2) && {
      addressCounty: pickRandom([
        'North Yorkshire',
        'Devon',
        'Kent',
        'Cheshire',
        'Suffolk'
      ])
    }),
    addressPostcode: pickRandom([
      'AB12 3CD',
      'SW1A 2AA',
      'EX1 1AA',
      'CH1 1AA',
      'IP1 1AA'
    ]),
    addressRegion: pickRandom(ADDRESS_REGIONS)
  }
}

// The main address is sometimes outside Great Britain, given as free text.
function buildMainAddress() {
  return chance(10)
    ? {
        internationalAddress: `${randomInt(1, 200)} Seed Avenue, Dublin, Ireland`
      }
    : buildAddress()
}

export function buildContact(name = 'Seed') {
  return {
    contactName: `${pickRandom(['Alice', 'Bob', 'Carol', 'Dave'])} ${name}`,
    ...(chance(2) && {
      contactJobTitle: pickRandom(['Manager', 'Owner', 'Agronomist'])
    }),
    contactTelephone: telephone(),
    contactEmail: `${name.toLowerCase()}${randomInt(1, 9999)}@example.com`
  }
}

// Amenity without agriculture or horticulture isn't asked about member schemes.
const isAmenityOnly = (sectors) =>
  sectors.includes(PROFESSIONAL_SECTOR.AMENITY) &&
  !sectors.includes(PROFESSIONAL_SECTOR.AGRICULTURE) &&
  !sectors.includes(PROFESSIONAL_SECTOR.HORTICULTURE)

function buildStoring() {
  if (chance(3)) {
    return { storing: [STORING.NONE] }
  }

  const storing = pickSubset([STORING.OWN, STORING.THIRD_PARTY])
  const storageLocation = storing.includes(STORING.OWN)
    ? pickSubset(STORAGE_LOCATIONS)
    : undefined

  return {
    storing,
    ...(storageLocation && { storageLocation }),
    ...(storageLocation?.includes(STORAGE_LOCATION.ANOTHER_ADDRESS) && {
      ownStorageAddresses: Array.from({ length: randomInt(1, 4) }, () =>
        buildAddress('Store Lane')
      )
    }),
    ...(storing.includes(STORING.THIRD_PARTY) && {
      storageContact: {
        ...buildContact('Storer'),
        businessName: `Seed Storage ${randomInt(1, 999)}`
      }
    })
  }
}

// The using PPPs answers, asked when "Using PPPs" is a business activity. Each
// follow-up question is only present when the answer it depends on asks it.
export function buildUsingPPPs() {
  const whoApplies = pickRandom(WHO_APPLIES_VALUES)
  const sectorCodes = pickSubset(PROFESSIONAL_SECTORS)
  const professionalSectors = withSometimesOther(
    sectorCodes,
    'Seed other sector'
  )
  const has = (sector) => sectorCodes.includes(sector)

  return {
    whoApplies,
    ...(whoApplies === WHO_APPLIES.CONTRACTOR && {
      contractor: {
        contractorName: `Seed Contractor ${randomInt(1, 999)}`,
        address: buildAddress('Contractor Road')
      }
    }),
    professionalSectors,
    ...(has(PROFESSIONAL_SECTOR.AGRICULTURE) && {
      agriSubsectors: withSometimesOther(pickSubset(AGRI_SUBSECTORS), 'Hops')
    }),
    ...(has(PROFESSIONAL_SECTOR.AMENITY) && {
      amenitySubsectors: withSometimesOther(
        pickSubset(AMENITY_SUBSECTORS),
        'Cemeteries'
      )
    }),
    ...(has(PROFESSIONAL_SECTOR.HORTICULTURE) && {
      hortiSubsectors: withSometimesOther(
        pickSubset(HORTI_SUBSECTORS),
        'Nursery'
      )
    }),
    ...(!isAmenityOnly(sectorCodes) && {
      memberSchemes: chance(4) ? [] : pickSubset(MEMBER_SCHEMES)
    }),
    ...buildStoring(),
    quantity: pickRandom(USING_QUANTITIES)
  }
}

// A record as POST /register accepts it: the persisted fields (reference,
// submittedAt and the seed marker) are added when it's inserted.
export function buildRecord() {
  const businessActivities = pickSubset(BUSINESS_ACTIVITIES)

  return {
    businessActivities,
    businessName: `Seed Company ${randomInt(1, 999)}`,
    address: buildMainAddress(),
    primaryContact: buildContact(),
    ...(businessActivities.includes(BUSINESS_ACTIVITY.USING) && {
      usingPPPs: buildUsingPPPs()
    })
  }
}

export async function seed(
  count,
  mongoUri = MONGO_URI,
  mongoDatabase = MONGO_DATABASE
) {
  const client = new MongoClient(mongoUri)

  try {
    await client.connect()
    const db = client.db(mongoDatabase)
    const collection = db.collection(OCR_REGISTRATION_COLLECTION)

    await collection.createIndex({ reference: 1 }, { unique: true })

    let inserted = 0

    while (inserted < count) {
      const reference = generateReference()
      try {
        await collection.insertOne({
          ...buildRecord(),
          reference,
          submittedAt: new Date(),
          ...SEED_MARKER
        })
        inserted++
        console.log(`[seed] Inserted ${reference}`)
      } catch (err) {
        if (
          err.code !== MONGO_DUPLICATE_KEY_ERROR ||
          !err.keyPattern?.reference
        ) {
          throw err
        }
      }
    }

    console.log(
      `\n[seed] Done — ${inserted} record(s) inserted into '${mongoDatabase}'.`
    )
  } finally {
    await client.close()
  }
}

export async function runCli(argv = process.argv) {
  const count = parseSeedArgs(argv)

  if (!Number.isInteger(count) || count < 1) {
    console.error('[seed] --count must be a positive integer')
    process.exit(1)
    return
  }

  await seed(count)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runCli().catch((err) => {
    console.error('[seed] Failed:', err.message)
    process.exit(1)
  })
}
