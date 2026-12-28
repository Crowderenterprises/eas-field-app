import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { Store } from './store.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

describe('on my way text and email', { concurrency: false }, () => {
  test('sample on my way, pay link, and review stay unsent and say why', async () => {
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-sample-send-')), 'store.json'))
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      calls.push(String(input))
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const first = await store.markOnMyWay('job_jordan')
      assert.equal(first.texted, false)
      assert.equal(first.emailed, false)
      assert.match(first.detail, /Not texted\. Sample data is on/)
      assert.match(first.detail, /Not emailed\. Sample data is on/)
      const again = await store.markOnMyWay('job_jordan', { resend: true })
      assert.equal(again.duplicate, false)
      assert.match(again.detail, /Sample data is on/)
      assert.equal(calls.some((url) => url.includes('leadconnectorhq.com')), false)

      await store.signJob('job_helen', { signatureName: 'Helen Cho', signatureDataUrl: signPng })
      const link = await store.sendPayLink('job_helen', 'http://127.0.0.1:9')
      assert.equal(link.texted, false)
      assert.equal(link.link.sentVia, null)
      assert.match(link.detail, /Sample data is on/)
      const linkAgain = await store.sendPayLink('job_helen', 'http://127.0.0.1:9')
      assert.equal(linkAgain.link.sentVia, null)
      assert.match(linkAgain.detail, /Nothing was texted/)

      const boot = await store.bootstrap()
      const helen = boot.jobs.find((job) => job.id === 'job_helen')
      assert.equal(helen?.customerLinked, false)
      const review = await store.sendReview('job_helen')
      assert.equal(review.sent, false)
      assert.match(review.detail, /Sample data is on/)
      const reviewAgain = await store.sendReview('job_helen')
      assert.equal(reviewAgain.sent, false)
      assert.equal(reviewAgain.duplicate, false)
    } finally {
      globalThis.fetch = original
    }
  })

  test('a linked customer gets the on my way text and email, and Send again resends both', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-omw-')), 'store.json'))
    const sent: { type?: string; subject?: string; emailFrom?: string; html?: string; message?: string; toNumber?: string }[] = []
    const original = globalThis.fetch
    const contact = { id: 'contact_omw', name: 'Owen Grant', phone: '4045550110', email: 'owen@example.com', tags: [] as string[], dnd: false }
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(JSON.parse(String(init?.body ?? '{}')) as { type?: string })
        return new Response(JSON.stringify({ messageId: 'msg_omw', status: 'pending' }), { status: 201 })
      }
      if (url.includes('/contacts/contact_omw') && !url.includes('/notes')) {
        return new Response(JSON.stringify({ contact }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_omw', calendarId, contactId: 'contact_omw', startTime: start, endTime: start, title: 'TEST On my way' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_omw/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_omw')) return new Response(JSON.stringify({ contact }), { status: 200 })
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      assert.equal(job!.customerLinked, true)
      const queued = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markOnMyWay(job!.id))
      assert.equal(queued.job.status, 'on_my_way')
      assert.equal(queued.pending, true)
      await store.flushBackground()
      const first = { ...queued, ...(await store.onMyWayResult(job!.id)) }
      assert.equal(first.texted, true)
      assert.equal(first.emailed, true)
      assert.equal(first.job.onMyWayTexted, true)
      assert.equal(first.job.onMyWayEmailed, true)
      assert.equal(sent.length, 2)
      assert.equal(sent[0]?.type, 'SMS')
      assert.equal(sent[0]?.toNumber, '4045550110')
      assert.match(String(sent[0]?.message), /on my way to you now/)
      assert.match(String(sent[0]?.message), /Call \(470\) 470-4078/)
      assert.equal(sent[1]?.type, 'Email')
      assert.equal(sent[1]?.subject, 'Your Express Air Solutions tech is on the way')
      assert.equal(sent[1]?.emailFrom, 'support@expressairsolutions.com')
      assert.match(String(sent[1]?.html), /Express Air Solutions/)
      assert.match(String(sent[1]?.html), /on my way to you now/)
      const activity = (await store.bootstrap()).activity.filter((entry) => entry.jobId === job!.id).map((entry) => entry.text)
      assert.ok(activity.includes('Texted'))
      assert.ok(activity.includes('Emailed'))

      await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markArrived(job!.id))
      await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markOnMyWay(job!.id, { resend: true }))
      await store.flushBackground()
      const resend = await store.onMyWayResult(job!.id)
      assert.equal(resend.job.status, 'started')
      assert.equal(sent.length, 4)
      assert.equal(sent[2]?.type, 'SMS')
      assert.equal(sent[3]?.type, 'Email')
    } finally {
      globalThis.fetch = original
      restore(previous)
    }
  })

  test('a missing CRM link, phone, or email is recorded and nothing is sent', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-omw-skip-')), 'store.json'))
    const sent: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(url)
        return new Response(JSON.stringify({ messageId: 'msg_email', status: 'pending' }), { status: 201 })
      }
      if (url.includes('/contacts/contact_nophone') && !url.includes('/notes')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_nophone', name: 'No Phone', phone: '', email: 'nophone@example.com', tags: [], dnd: false } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const created = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.createCustomer({
        name: 'Unlinked Client',
        phone: '4045550198',
        email: 'unlinked@example.com',
        line1: '10 Main St',
        city: 'Atlanta',
        state: 'GA',
        zip: '30303',
      }))
      const job = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.createJob({
        customerId: created.id,
        techId: null,
        date: new Date().toISOString().slice(0, 10),
        start: '09:00',
        end: '11:00',
        lines: [{ name: 'Air duct cleaning', price: 349, catalogId: 'cat_duct' }],
      }))
      const unlinked = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markOnMyWay(job.id))
      assert.equal(unlinked.texted, false)
      assert.equal(unlinked.emailed, false)
      assert.match(unlinked.detail, /Customer is not linked to the CRM/)
      assert.equal(sent.length, 0)

      const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_nophone', calendarId, contactId: 'contact_nophone', startTime: start, endTime: start, title: 'TEST No phone' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_nophone/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_nophone')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_nophone', name: 'No Phone', phone: '', email: 'nophone@example.com', tags: [], dnd: false } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const imported = boot.jobs.find((entry) => entry.id.startsWith('job_hl_') && entry.customerId !== job.customerId)
      assert.ok(imported)
      await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markOnMyWay(imported!.id))
      await store.flushBackground()
      const partial = await store.onMyWayResult(imported!.id)
      assert.equal(partial.texted, false)
      assert.equal(partial.emailed, true)
      assert.match(partial.detail, /Not texted\. No phone number/)
      assert.match(partial.detail, /Emailed/)
      assert.equal(sent.length, 1)
    } finally {
      globalThis.fetch = original
      restore(previous)
    }
  })

  test('Mister Brush and DND on my way never contact the customer', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    delete process.env.DATABASE_URL
    process.env.HIGHLEVEL_SEND = '1'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-omw-dnd-')), 'store.json'))
    const calls: string[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      calls.push(String(input))
      const url = String(input)
      if (url.includes('/calendars/events')) {
        const calendarId = new URL(url).searchParams.get('calendarId')
        if (calendarId === 'wEAEErenKMTa4CU0Z6ae') {
          const start = new Date(Date.now() + 60 * 60 * 1000).toISOString()
          return new Response(JSON.stringify({ events: [{ id: 'appt_brush', calendarId, contactId: 'contact_brush', startTime: start, endTime: start, title: 'TEST Brush' }] }), { status: 200 })
        }
        return new Response(JSON.stringify({ events: [] }), { status: 200 })
      }
      if (url.includes('/contacts/contact_brush')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_brush', name: 'Brush Client', phone: '4045550177', email: 'brush@example.com', tags: ['mister brush'], dnd: true } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      await store.importHighLevel(globalThis.fetch)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      assert.equal(job!.source, 'mister_brush')
      calls.length = 0
      const result = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.markOnMyWay(job!.id))
      assert.equal(result.texted, false)
      assert.equal(result.emailed, false)
      assert.match(result.detail, /Mister Brush/)
      assert.equal(calls.some((url) => url.includes('/conversations/messages')), false)
    } finally {
      globalThis.fetch = original
      restore(previous)
    }
  })
})
