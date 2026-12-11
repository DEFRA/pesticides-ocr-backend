/**
 * Checks this repo's POST /register example submissions match the other
 * repo's copy on GitHub (pesticides-ocr-frontend <-> pesticides-ocr-backend).
 * See contract/register-examples/README.md.
 *
 * Usage:
 *   npm run contract:check                   # against the other repo's main
 *   npm run contract:check -- my-branch,main # the first of these it has
 *
 * The branches can also be set with CONTRACT_REMOTE_REF (default main). CI
 * tries the pull request's own branch first, so two pull requests with the
 * same branch name are checked against each other before either is merged.
 * Exits 1 if the copies differ, or if none of the branches has the folder.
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
// Sub-folders are skipped, as they are in the other repo's listing.
export function readLocalExamples(dir = path.join(rootDir, EXAMPLES_PATH)) {
  return Object.fromEntries(
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => [
        entry.name,
        readFileSync(path.join(dir, entry.name), 'utf8')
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

const API_ORIGIN = 'https://api.github.com'

// The other repo's copy, read with GitHub's API. Returns null if the folder
// doesn't exist there (404). Throws if it can't be read otherwise, rather
// than reporting every file as missing.
export async function fetchRemoteExamples(repo, ref, fetchFn = fetch) {
  const apiHeaders = {
    Accept: 'application/vnd.github+json',
    ...(process.env.GITHUB_TOKEN && {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`
    })
  }
  // The token is only ever sent to the GitHub API, never to download URLs.
  const get = (url) =>
    fetchFn(url, {
      headers: new URL(url).origin === API_ORIGIN ? apiHeaders : {},
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })

  const listing = await get(
    `${API_ORIGIN}/repos/${repo}/contents/${EXAMPLES_PATH}?ref=${encodeURIComponent(ref)}`
  )
  if (listing.status === 404) {
    return null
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

// The branches to compare with, in order: the first one the other repo has the
// folder on is used. A missing folder on all of them is an error, so a wrong
// branch or a moved folder can't switch the check off.
export function refsToTry(arg, env = process.env) {
  return (arg ?? env.CONTRACT_REMOTE_REF ?? 'main')
    .split(',')
    .map((ref) => ref.trim())
    .filter(Boolean)
}

export async function main(
  [argRefs],
  { packageName, local = readLocalExamples, fetchFn = fetch } = {}
) {
  const refs = refsToTry(argRefs)
  const repo = otherRepo(
    packageName ??
      JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8')).name
  )

  for (const ref of refs) {
    const remote = await fetchRemoteExamples(repo, ref, fetchFn)
    if (remote === null) {
      console.warn(`${EXAMPLES_PATH} not found in ${repo} (${ref})`)
      continue
    }

    const differences = compareExamples(local(), remote)
    if (differences.length) {
      console.error(
        `${EXAMPLES_PATH} doesn't match ${repo} (${ref}):\n${differences.join('\n')}`
      )
      return 1
    }
    console.log(`${EXAMPLES_PATH} matches ${repo} (${ref})`)
    return 0
  }

  console.error(
    `${EXAMPLES_PATH} not found in ${repo} on ${refs.join(' or ')}: the folder or branch doesn't exist there`
  )
  return 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
