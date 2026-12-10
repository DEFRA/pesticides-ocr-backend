/**
 * Checks this repo's POST /register example submissions match the other
 * repo's copy on GitHub (pesticides-ocr-frontend <-> pesticides-ocr-backend).
 * See contract/register-examples/README.md.
 *
 * Usage:
 *   npm run contract:check              # against the other repo's main
 *   npm run contract:check -- my-branch # against another branch there
 *
 * Set GITHUB_TOKEN if GitHub's rate limit for anonymous requests is reached.
 * Behind a proxy, run it with NODE_USE_ENV_PROXY=1 and HTTPS_PROXY set.
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const EXAMPLES_PATH = 'contract/register-examples'

const OTHER_REPO = {
  'pesticides-ocr-backend': 'DEFRA/pesticides-ocr-frontend',
  'pesticides-ocr-frontend': 'DEFRA/pesticides-ocr-backend'
}

const rootDir = fileURLToPath(new URL('..', import.meta.url))

// { 'file name': 'contents' } for each file in a folder of examples.
export function readLocalExamples(dir = path.join(rootDir, EXAMPLES_PATH)) {
  return Object.fromEntries(
    readdirSync(dir).map((file) => [
      file,
      readFileSync(path.join(dir, file), 'utf8')
    ])
  )
}

// The files that are only here, only there, or different in each.
export function compareExamples(local, remote) {
  const names = [...new Set([...Object.keys(local), ...Object.keys(remote)])]

  return names.sort().flatMap((name) => {
    if (!(name in remote)) {
      return [`${name}: only in this repo`]
    }
    if (!(name in local)) {
      return [`${name}: only in the other repo`]
    }
    return local[name] === remote[name] ? [] : [`${name}: differs`]
  })
}

const TIMEOUT_MS = 10_000

// The other repo's copy, read with GitHub's API. Throws if it can't be read,
// rather than reporting every file as missing.
export async function fetchRemoteExamples(repo, ref, fetchFn = fetch) {
  const headers = {
    Accept: 'application/vnd.github+json',
    ...(process.env.GITHUB_TOKEN && {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`
    })
  }
  const get = (url) =>
    fetchFn(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })

  const listing = await get(
    `https://api.github.com/repos/${repo}/contents/${EXAMPLES_PATH}?ref=${encodeURIComponent(ref)}`
  )
  if (listing.status === 404) {
    throw new Error(
      `${EXAMPLES_PATH} not found in ${repo} (${ref}): the branch or folder doesn't exist there, or the repo needs a GITHUB_TOKEN`
    )
  }
  if (!listing.ok) {
    throw new Error(
      `GitHub returned ${listing.status} listing ${repo} (${ref})`
    )
  }

  const files = (await listing.json()).filter((item) => item.type === 'file')
  const contents = await Promise.all(
    files.map(async (file) => {
      const response = await get(file.download_url)
      if (!response.ok) {
        throw new Error(`GitHub returned ${response.status} for ${file.name}`)
      }
      return [file.name, await response.text()]
    })
  )
  return Object.fromEntries(contents)
}

export function otherRepo(packageName) {
  const repo = OTHER_REPO[packageName]
  if (!repo) {
    throw new Error(
      `No other repo known for ${packageName}: expected one of ${Object.keys(OTHER_REPO).join(', ')}`
    )
  }
  return repo
}

async function main([ref = 'main']) {
  const { name } = JSON.parse(
    readFileSync(path.join(rootDir, 'package.json'), 'utf8')
  )
  const repo = otherRepo(name)
  const differences = compareExamples(
    readLocalExamples(),
    await fetchRemoteExamples(repo, ref)
  )

  if (differences.length) {
    console.error(
      `${EXAMPLES_PATH} doesn't match ${repo} (${ref}):\n${differences.join('\n')}`
    )
    return 1
  }
  console.log(`${EXAMPLES_PATH} matches ${repo} (${ref})`)
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
