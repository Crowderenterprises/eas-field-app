import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: async () => {
          await new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())))
          await store.close()
        },
      })
    })
  })
}

describe('instant assignment and non-blocking office bootstrap', { concurrency: false }, () => {
  test('PATCH /api/jobs/:id saves immediately even when HighLevel appointment sync is slow or fails, and GET /api/bootstrap does not wait on HighLevel pull', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_RETRY_BASE_MS: process.env.HIGHLEVEL_RETRY_BASE_MS,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'on'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_RETRY_BASE_MS = '0'
    delete process.env.DATABASE_URL

    let pullCalls = 0
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('https://services.leadconnectorhq.com/')) {
        if (url.includes('/calendars/events?')) {
          pullCalls += 1
          await new Promise((r) => setTimeout(r, 600))
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/calendars/events/appointments/')) {
          await new Promise((r) => setTimeout(r, 600))
          return new Response('rate limited', { status: 429 })
        }
        return new Response('{}', { status: 200 })
      }
      return original(input, init)
    }) as typeof fetch

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-assign-speed-'))
    const file = path.join(dir, 'store.json')
    const seed = new Store(file)
    await seed.bootstrap()
    await seed.close()

    const { port, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
    try {
      const t0 = Date.now()
      const boot = await fetch(`${base}/api/bootstrap`, { headers: owner })
      const bootMs = Date.now() - t0
      assert.equal(boot.status, 200)
      assert.equal(bootMs < 450, true, `bootstrap waited on HighLevel pull (${bootMs}ms)`)
      assert.equal(pullCalls > 0, true, 'bootstrap should still kick off background pull')

      const t1 = Date.now()
      const assigned = await fetch(`${base}/api/jobs/job_malik`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ techId: 'tech_alicia' }),
      })
      const assignMs = Date.now() - t1
      assert.equal(assigned.status, 200)
      assert.equal(assignMs < 450, true, `assign waited on HighLevel sync (${assignMs}ms)`)
      const body = await assigned.json() as { techId: string }
      assert.equal(body.techId, 'tech_alicia')

      const check = await fetch(`${base}/api/bootstrap`, { headers: owner })
      const checkBody = await check.json() as { jobs: { id: string; techId: string | null }[] }
      assert.equal(checkBody.jobs.find((job) => job.id === 'job_malik')?.techId, 'tech_alicia')
    } finally {
      globalThis.fetch = original
      await close()
      restore(previous)
    }
  })
})
