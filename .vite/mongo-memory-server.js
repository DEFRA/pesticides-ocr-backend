import { setup as startMongo, teardown as stopMongo } from 'vitest-mongodb'

export async function setup() {
  await startMongo({
    type: 'replSet',
    serverOptions: {
      replSet: { count: 1, storageEngine: 'wiredTiger' },
      // mongodb-memory-server's default launch timeout is a hardcoded 10s
      // (not configurable via hookTimeout above), which a cold/slow disk
      // (e.g. antivirus-scanned Windows dev machines) can exceed even
      // though the mongod process itself starts up fine, just slowly.
      // 30s gives it headroom without masking a genuinely hung instance.
      instanceOpts: [{ launchTimeout: 30000 }]
    }
  })
  process.env.MONGO_URI = globalThis.__MONGO_URI__
}

export const teardown = stopMongo
