import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import { DEFAULT_PULL_INTERVAL_SECONDS, pullIntervalSeconds } from './highlevelPull.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

describe('HighLevel pull timing', { concurrency: false }, () => {
  test('pull interval defaults to 120 seconds and can be configured', () => {
    assert.equal(DEFAULT_PULL_INTERVAL_SECONDS, 120)
    assert.equal(pullIntervalSeconds({}), 120)
    assert.equal(pullIntervalSeconds({ HL_PULL_INTERVAL_SECONDS: '90' }), 90)
    assert.equal(pullIntervalSeconds({ HL_PULL_INTERVAL_SECONDS: 'nope' }), 120)
  })

  test('office open pulls once, a second open within 60 seconds does not, and a technician open does not pull', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'on'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    delete process.env.DATABASE_URL
    const requested: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('https://services.leadconnectorhq.com/')) {
        requested.push(url)
        if (url.includes('/calendars/events')) return new Response(JSON.stringify({ events: [] }), { status: 200 })
        return new Response('{}', { status: 404 })
      }
      return original(input, init)
    }) as typeof fetch
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pull-timing-'))
    const file = path.join(dir, 'store.json')
    const seed = new Store(file)
    await seed.bootstrap()
    await seed.close()
    const { port, close } = await listen(file)
    try {
      const office = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'office' } })
      assert.equal(office.status, 200)
      const firstCount = requested.filter((url) => url.includes('/calendars/events')).length
      assert.equal(firstCount > 0, true)
      const again = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'office' } })
      assert.equal(again.status, 200)
      assert.equal(requested.filter((url) => url.includes('/calendars/events')).length, firstCount)
      const beforeTech = requested.length
      const tech = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' } })
      assert.equal(tech.status, 200)
      assert.equal(requested.length, beforeTech)
    } finally {
      globalThis.fetch = original
      await close()
      restore(previous)
    }
  })

  test('overlapping pulls share one run and a 429 backs off the next pull', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'on'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    delete process.env.DATABASE_URL
    let calendarCalls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-pull-overlap-')), 'store.json'))
    const slowFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.includes('/calendars/events')) {
        calendarCalls += 1
        await gate
        return new Response(JSON.stringify({ events: [] }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }
    try {
      const first = store.pullHighLevelIfDue('test-pull', { fetchImpl: slowFetch })
      const second = store.pullHighLevelIfDue('test-pull', { fetchImpl: slowFetch })
      release?.()
      const [a, b] = await Promise.all([first, second])
      assert.equal(a.ran, true)
      assert.equal(b.ran, false)
      assert.equal(b.reason, 'in-flight')
      const callsAfterPair = calendarCalls
      assert.equal(callsAfterPair > 0, true)

      const limited = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-pull-429-')), 'store.json'))
      let limitedCalls = 0
      const limitedFetch: typeof fetch = async (input) => {
        if (String(input).includes('/calendars/events')) {
          limitedCalls += 1
          return new Response('rate limited', { status: 429 })
        }
        return new Response('{}', { status: 404 })
      }
      await assert.rejects(() => limited.pullHighLevelIfDue('test-429', { fetchImpl: limitedFetch }))
      const afterFail = limitedCalls
      const skipped = await limited.pullHighLevelIfDue('test-429', { fetchImpl: limitedFetch })
      assert.equal(skipped.ran, false)
      assert.equal(skipped.reason, 'backoff')
      assert.equal(limitedCalls, afterFail)
      await limited.close()

      const previousBackoff = process.env.HL_PULL_BACKOFF_MS
      process.env.HL_PULL_BACKOFF_MS = '30'
      const quiet = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-pull-quiet-')), 'store.json'))
      let quietCalls = 0
      let allowSuccess = false
      const quietFetch: typeof fetch = async (input) => {
        if (String(input).includes('/calendars/events')) {
          quietCalls += 1
          if (!allowSuccess) return new Response('rate limited', { status: 429 })
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      }
      try {
        const quietResult = await quiet.pullHighLevelIfDue('startup-pull', { quiet: true, fetchImpl: quietFetch })
        assert.equal(quietResult.ran, false)
        assert.equal(quietResult.reason, 'error')
        const callsAfterQuiet = quietCalls
        assert.equal(callsAfterQuiet > 0, true)
        allowSuccess = true
        await new Promise((resolve) => setTimeout(resolve, 80))
        assert.equal(quietCalls > callsAfterQuiet, true)
      } finally {
        if (previousBackoff == null) delete process.env.HL_PULL_BACKOFF_MS
        else process.env.HL_PULL_BACKOFF_MS = previousBackoff
        await quiet.close()
      }
    } finally {
      await store.close()
      restore(previous)
    }
  })
})
