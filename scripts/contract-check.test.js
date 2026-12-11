import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, test, expect, vi } from 'vitest'

import {
  compareExamples,
  fetchRemoteExamples,
  main,
  otherRepo,
  readLocalExamples,
  refsToTry
} from './contract-check.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

// A GitHub stand-in that has the folder only on the branches given.
const githubWith = (files, ...branches) => {
  return async (url) => {
    if (!url.includes('/contents/')) {
      return new Response(files[url.split('/').pop()])
    }
    const ref = decodeURIComponent(url.split('?ref=')[1])
    return branches.includes(ref)
      ? Response.json(
          Object.keys(files).map((name) => ({
            type: 'file',
            name,
            download_url: `https://raw.githubusercontent.com/${name}`
          }))
        )
      : new Response(null, { status: 404 })
  }
}

describe('contract check main', () => {
  const options = (fetchFn, local = { 'a.json': '{}' }) => ({
    packageName: 'pesticides-ocr-backend',
    local: () => local,
    fetchFn
  })

  test('passes when the copy on the first branch that has the folder matches', async () => {
    const fetchFn = githubWith({ 'a.json': '{}' }, 'feature/x', 'main')

    await expect(main(['feature/x,main'], options(fetchFn))).resolves.toBe(0)
  })

  test('falls back to the next branch when the first has no folder', async () => {
    const fetchFn = githubWith({ 'a.json': '{}' }, 'main')

    await expect(main(['feature/x,main'], options(fetchFn))).resolves.toBe(0)
  })

  test('fails when the copies differ', async () => {
    const fetchFn = githubWith({ 'a.json': '{"changed":true}' }, 'main')

    await expect(main(['main'], options(fetchFn))).resolves.toBe(1)
  })

  test('fails when none of the branches has the folder', async () => {
    const fetchFn = githubWith({ 'a.json': '{}' }, 'main')

    await expect(main(['typo'], options(fetchFn))).resolves.toBe(1)
  })

  test('takes the branches from the argument, then CONTRACT_REMOTE_REF, then main', () => {
    expect(refsToTry('a, b', {})).toEqual(['a', 'b'])
    expect(refsToTry(undefined, { CONTRACT_REMOTE_REF: 'c,main' })).toEqual([
      'c',
      'main'
    ])
    expect(refsToTry(undefined, {})).toEqual(['main'])
  })
})

describe('contract check', () => {
  test('finds nothing when both copies are the same', () => {
    const files = { '01-a.json': '{}', 'README.md': '# Examples' }

    expect(compareExamples(files, { ...files })).toEqual([])
  })

  test('lists files that differ or are only on one side', () => {
    expect(
      compareExamples(
        { '01-a.json': '{"a":1}', '02-b.json': '{}' },
        { '01-a.json': '{"a":2}', '03-c.json': '{}' }
      )
    ).toEqual([
      '01-a.json: differs',
      '02-b.json: only in this repo',
      '03-c.json: only in the other repo'
    ])
  })

  test("reads this repo's examples", () => {
    const examples = readLocalExamples()

    expect(Object.keys(examples)).toContain('01-selling-only.json')
    expect(Object.keys(examples)).toContain('README.md')
  })

  test('skips sub-folders when reading local examples', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'examples-'))
    writeFileSync(path.join(dir, 'a.json'), '{}')
    mkdirSync(path.join(dir, 'old'))

    expect(readLocalExamples(dir)).toEqual({ 'a.json': '{}' })
  })

  test("reads the other repo's copy from GitHub", async () => {
    const listing = [
      { type: 'file', name: '01-a.json', download_url: 'https://raw/01' },
      { type: 'dir', name: 'old', download_url: null }
    ]
    const fetchFn = async (url) =>
      url.includes('/contents/')
        ? Response.json(listing)
        : new Response('{"a":1}')

    await expect(
      fetchRemoteExamples('DEFRA/repo', 'my-branch', fetchFn)
    ).resolves.toEqual({ '01-a.json': '{"a":1}' })
  })

  test("returns null when the other repo's folder doesn't exist yet", async () => {
    const fetchFn = async () => new Response(null, { status: 404 })

    await expect(
      fetchRemoteExamples('DEFRA/repo', 'main', fetchFn)
    ).resolves.toBeNull()
  })

  test('fails on other GitHub errors', async () => {
    const fetchFn = async () => new Response(null, { status: 500 })

    await expect(
      fetchRemoteExamples('DEFRA/repo', 'main', fetchFn)
    ).rejects.toThrow('GitHub returned 500')
  })

  test('sends the token to the GitHub API only, not to download URLs', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'secret')
    const seen = {}
    const fetchFn = async (url, { headers }) => {
      seen[new URL(url).host] = headers.Authorization
      return url.includes('/contents/')
        ? Response.json([
            {
              type: 'file',
              name: 'a.json',
              download_url: 'https://raw.githubusercontent.com/a'
            }
          ])
        : new Response('{}')
    }

    await fetchRemoteExamples('DEFRA/repo', 'main', fetchFn)

    expect(seen).toEqual({
      'api.github.com': 'Bearer secret',
      'raw.githubusercontent.com': undefined
    })
  })

  test('compares the frontend with the backend and the backend with the frontend', () => {
    expect(otherRepo('pesticides-ocr-frontend')).toBe(
      'DEFRA/pesticides-ocr-backend'
    )
    expect(otherRepo('pesticides-ocr-backend')).toBe(
      'DEFRA/pesticides-ocr-frontend'
    )
    expect(() => otherRepo('another-service')).toThrow(
      'No other repo known for another-service'
    )
  })
})
