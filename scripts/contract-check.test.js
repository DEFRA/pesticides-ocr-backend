import { describe, test, expect } from 'vitest'

import {
  compareExamples,
  fetchRemoteExamples,
  otherRepo,
  readLocalExamples
} from './contract-check.js'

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

  test("says when the other repo's folder can't be found", async () => {
    const fetchFn = async () => new Response(null, { status: 404 })

    await expect(
      fetchRemoteExamples('DEFRA/repo', 'my-branch', fetchFn)
    ).rejects.toThrow(
      'contract/register-examples not found in DEFRA/repo (my-branch)'
    )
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
