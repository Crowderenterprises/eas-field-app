import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { Store } from './store.ts'

const office = { role: 'office' as const, techId: null, name: 'Office', userId: 'office' }

function slowFetch(delayMs: number, calls: string[], contact: Record<string, unknown>) {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (url.includes('/conversations/messages')) return new Response(JSON.stringify({ messageId: 'msg', status: 'pending' }), { status: 201 })
    if (url.includes('/contacts/') && !url.includes('/notes')) return new Response(JSON.stringify({ contact }), { status: 200 })
    if (url.includes('/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    if (url.includes('/calendars/events')) return new Response(JSON.stringify({ events: [] }), { status: 200 })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
}

async function linkedJob(store: Store, contactId: string, fetchImpl: typeof fetch) {
  const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
  const original = globalThis.fetch
  await store.importHighLevel(async (input) => {
    const url = String(input)
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') return new Response(JSON.stringify({ events: [{ id: `appt_${contactId}`, calendarId, contactId, startTime: start, endTime: start, title: 'TEST speed' }] }), { status: 200 })
      return new Response(JSON.stringify({ events: [] }), { status: 200 })
    }
    if (url.includes(`/contacts/${contactId}/notes`)) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    if (url.includes(`/contacts/${contactId}`)) return new Response(JSON.stringify({ contact: { id: contactId, name: 'Speed Client', phone: '4045550111', email: 'speed@example.com', tags: [] } }), { status: 200 })
    return new Response('{}', { status: 404 })
  })
  globalThis.fetch = original
  void fetchImpl
  const boot = await store.bootstrap()
  return boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))!
}

describe('step buttons do not wait on HighLevel', { concurrency: false }, () => {
  test('On my way returns fast while the text and email send in the background, and a retry does not send twice', async () => {
    const previous = { SAMPLE_DATA: process.env.SAMPLE_DATA, HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND, HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN, HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID, DATABASE_URL: process.env.DATABASE_URL }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-step-speed-')), 'store.json'))
    const original = globalThis.fetch
    try {
      const job = await linkedJob(store, 'contact_speed', original)
      const calls: string[] = []
      globalThis.fetch = slowFetch(400, calls, { id: 'contact_speed', phone: '4045550111', email: 'speed@example.com', tags: [], dnd: false })
      const t0 = Date.now()
      const first = await runAs(office, () => store.markOnMyWay(job.id))
      const elapsed = Date.now() - t0
      assert.ok(elapsed < 300, `On my way took ${elapsed}ms`)
      assert.equal(first.pending, true)
      assert.equal(first.job.status, 'on_my_way')
      const retry = await runAs(office, () => store.markOnMyWay(job.id))
      assert.equal(retry.duplicate, true)
      const arrivedStart = Date.now()
      const arrived = await runAs(office, () => store.markArrived(job.id))
      assert.ok(Date.now() - arrivedStart < 300, 'Start job waited on HighLevel')
      assert.equal(arrived.job.status, 'started')
      await store.flushBackground()
      const sends = calls.filter((call) => call.startsWith('POST') && call.includes('/conversations/messages'))
      assert.equal(sends.length, 2)
      const result = await store.onMyWayResult(job.id)
      assert.equal(result.texted, true)
      assert.equal(result.emailed, true)
      assert.equal(result.pending, false)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await store.close()
    }
  })

  test('a Mister Brush tag found on the CRM contact in the background still blocks the text and email', async () => {
    const previous = { SAMPLE_DATA: process.env.SAMPLE_DATA, HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND, HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN, HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID, DATABASE_URL: process.env.DATABASE_URL }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-step-mb-')), 'store.json'))
    const original = globalThis.fetch
    try {
      const job = await linkedJob(store, 'contact_mbcrm', original)
      const calls: string[] = []
      globalThis.fetch = slowFetch(50, calls, { id: 'contact_mbcrm', phone: '4045550111', email: 'speed@example.com', tags: ['Mister Brush'], dnd: false })
      await runAs(office, () => store.markOnMyWay(job.id))
      await store.flushBackground()
      assert.equal(calls.some((call) => call.includes('/conversations/messages')), false)
      const result = await store.onMyWayResult(job.id)
      assert.equal(result.texted, false)
      assert.equal(result.emailed, false)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await store.close()
    }
  })
})
