import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { REVIEW_URL } from '../shared/brand.ts'
import { reviewRequestMessage, reviewRequestPlan } from '../shared/reviewMessage.ts'
import { runAs } from './access.ts'
import { Store } from './store.ts'

const link = 'https://g.page/r/CT6yCU38fsPUEAI/review'

describe('review request message', () => {
  test('uses the approved review link and greeting', () => {
    assert.equal(REVIEW_URL, link)
    assert.equal(
      reviewRequestMessage('Owen Grant'),
      `Hi Owen, thank you for choosing Express Air Solutions! If you were happy with our work, would you leave us a quick Google review? ${link} It really helps our small business.`,
    )
    assert.match(reviewRequestMessage('  '), /^Hi there, thank you for choosing Express Air Solutions!/)
    assert.equal(reviewRequestMessage('Owen Grant').includes('enterprisescrowder'), false)
  })

  test('phone-only sends a text', () => {
    const plan = reviewRequestPlan({ customerName: 'Owen Grant', phone: '(404) 555-0110', email: '' })
    assert.equal(plan.sms, true)
    assert.equal(plan.email, false)
    assert.equal(plan.skip, null)
    assert.equal(plan.channelsLabel, 'text')
    assert.equal(plan.subject, 'How did we do?')
  })

  test('email-only sends an email', () => {
    const plan = reviewRequestPlan({ customerName: 'Owen Grant', phone: '', email: 'owen@example.com' })
    assert.equal(plan.sms, false)
    assert.equal(plan.email, true)
    assert.equal(plan.channelsLabel, 'email')
  })

  test('both phone and email send both', () => {
    const plan = reviewRequestPlan({ customerName: 'Owen Grant', phone: '4045550110', email: 'owen@example.com' })
    assert.equal(plan.sms, true)
    assert.equal(plan.email, true)
    assert.equal(plan.channelsLabel, 'text and email')
  })

  test('neither phone nor email sends nothing', () => {
    const plan = reviewRequestPlan({ customerName: 'Owen Grant', phone: '555', email: 'not-an-email' })
    assert.equal(plan.sms, false)
    assert.equal(plan.email, false)
    assert.equal(plan.skip, 'neither')
  })

  test('Mister Brush and DND skip the send', () => {
    assert.equal(reviewRequestPlan({ customerName: 'Camila', phone: '4045550100', email: 'c@example.com', misterBrush: true }).skip, 'dnd')
    assert.equal(reviewRequestPlan({ customerName: 'Camila', phone: '4045550100', email: 'c@example.com', dnd: true }).skip, 'dnd')
    assert.equal(reviewRequestPlan({ customerName: 'Camila', phone: '4045550100', email: 'c@example.com', tags: ['Mister Brush'] }).skip, 'dnd')
  })

  test('a guarded send uses both channels once, and DND sends nothing', async () => {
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
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-review-')), 'store.json'))
    const sent: { type?: string; message?: string; subject?: string; fromNumber?: string; emailFrom?: string }[] = []
    const original = globalThis.fetch
    let contact = { id: 'contact_review', name: 'Owen Grant', phone: '4045550110', email: 'owen@example.com', tags: [] as string[], dnd: false }
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(JSON.parse(String(init?.body ?? '{}')) as { type?: string })
        return new Response(JSON.stringify({ messageId: 'msg_review', status: 'pending' }), { status: 201 })
      }
      if (url.includes('/contacts/contact_review') && !url.includes('/notes')) {
        return new Response(JSON.stringify({ contact }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      const importContact = async (input: Parameters<typeof fetch>[0]) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_review', calendarId, contactId: 'contact_review', startTime: start, endTime: start, title: 'TEST Review' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_review/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_review')) return new Response(JSON.stringify({ contact }), { status: 200 })
        return new Response('{}', { status: 404 })
      }
      await store.importHighLevel(importContact)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.setStatus(job!.id, 'completed'))
      const first = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.sendReview(job!.id))
      assert.equal(first.sent, true)
      assert.deepEqual(first.channels, ['sms', 'email'])
      assert.match(first.detail, /Review request sent ✓ text and email/)
      assert.equal(sent.length, 2)
      assert.equal(sent[0]?.type, 'SMS')
      assert.equal(sent[0]?.fromNumber, '+14704704078')
      assert.match(String(sent[0]?.message), /Hi Owen, thank you for choosing Express Air Solutions!/)
      assert.match(String(sent[0]?.message), /https:\/\/g\.page\/r\/CT6yCU38fsPUEAI\/review/)
      assert.equal(sent[1]?.type, 'Email')
      assert.equal(sent[1]?.subject, 'How did we do?')
      assert.equal(sent[1]?.emailFrom, 'support@expressairsolutions.com')
      const again = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.sendReview(job!.id))
      assert.equal(again.duplicate, true)
      assert.equal(sent.length, 2)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('a DND contact is not sent a review request', async () => {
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
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-review-dnd-')), 'store.json'))
    const sent: unknown[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input)
      if (url.includes('/conversations/messages')) {
        sent.push(url)
        return new Response(JSON.stringify({ messageId: 'msg_review' }), { status: 201 })
      }
      if (url.includes('/contacts/contact_dnd') && !url.includes('/notes')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_dnd', name: 'Camila Ruiz', phone: '4045550199', email: 'camila@example.com', tags: ['mister brush'], dnd: true } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    try {
      const start = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      await store.importHighLevel(async (input) => {
        const url = String(input)
        if (url.includes('/calendars/events')) {
          const calendarId = new URL(url).searchParams.get('calendarId')
          if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
            return new Response(JSON.stringify({ events: [{ id: 'appt_dnd', calendarId, contactId: 'contact_dnd', startTime: start, endTime: start, title: 'TEST DND' }] }), { status: 200 })
          }
          return new Response(JSON.stringify({ events: [] }), { status: 200 })
        }
        if (url.includes('/contacts/contact_dnd/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
        if (url.includes('/contacts/contact_dnd')) {
          return new Response(JSON.stringify({ contact: { id: 'contact_dnd', name: 'Camila Ruiz', phone: '4045550199', email: 'camila@example.com', tags: ['mister brush'], dnd: true } }), { status: 200 })
        }
        return new Response('{}', { status: 404 })
      })
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id.startsWith('job_hl_'))
      assert.ok(job)
      await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.setStatus(job!.id, 'completed'))
      const result = await runAs({ role: 'office', techId: null, name: 'Office', userId: 'office' }, () => store.sendReview(job!.id))
      assert.equal(result.sent, false)
      assert.equal(result.detail, 'Not sent (Mister Brush/DND)')
      assert.equal(sent.length, 0)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
