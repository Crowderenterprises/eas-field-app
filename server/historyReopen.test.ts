import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { addDays, nyDateISO } from '../shared/format.ts'
import { runAs } from './access.ts'
import { CROWDER_HIGHLEVEL_USER_ID } from './officeConfig.ts'
import { Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

type Remote = {
  id: string
  calendarId: string
  contactId: string
  startTime: string
  endTime: string
  appointmentStatus: string
  assignedUserId: string
}

function crmFetch(events: Remote[], notes: Record<string, string[]>) {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    if (url.includes('/calendars/events/appointments/')) return new Response('{}', { status: 404 })
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      const page = events.filter((event) => event.calendarId === calendarId)
      return new Response(JSON.stringify({ events: page }), { status: 200 })
    }
    if (url.includes('/invoices/')) return new Response(JSON.stringify({ invoices: [] }), { status: 200 })
    const contactId = events.find((event) => url.includes(`/contacts/${event.contactId}`))?.contactId
    if (contactId && url.includes('/notes')) {
      return new Response(JSON.stringify({ notes: (notes[contactId] ?? []).map((body) => ({ body })) }), { status: 200 })
    }
    if (contactId) {
      return new Response(JSON.stringify({
        contact: { id: contactId, name: contactId, phone: '4045550166', email: `${contactId}@example.com`, address1: '8 Pine St', city: 'Atlanta', state: 'GA', postalCode: '30303', tags: [] },
      }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }
  return fetchImpl
}

describe('history import reschedule', { concurrency: false }, () => {
  test('a future confirmed reschedule reopens a history-only completion and leaves real work closed', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      DATABASE_URL: process.env.DATABASE_URL,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.HIGHLEVEL_SEND
    delete process.env.DATABASE_URL
    process.env.OFFICE_CONFIG = JSON.stringify({
      techs: [{ id: 'tech_crowder', name: 'Ben', highlevelUserId: CROWDER_HIGHLEVEL_USER_ID }],
    })
    const today = nyDateISO()
    const past = addDays(today, -1)
    const future = addDays(today, 9)
    const keptDay = addDays(today, 11)
    const calendarId = '3sxeoDNEVED11Veg7SZC'
    const reopenEvent: Remote = {
      id: 'appt_reopen',
      calendarId,
      contactId: 'contact_reopen',
      startTime: `${past}T15:00:00.000Z`,
      endTime: `${past}T16:00:00.000Z`,
      appointmentStatus: 'confirmed',
      assignedUserId: CROWDER_HIGHLEVEL_USER_ID,
    }
    const keptEvent: Remote = {
      id: 'appt_kept',
      calendarId,
      contactId: 'contact_kept',
      startTime: `${past}T17:00:00.000Z`,
      endTime: `${past}T18:00:00.000Z`,
      appointmentStatus: 'confirmed',
      assignedUserId: CROWDER_HIGHLEVEL_USER_ID,
    }
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-history-reopen-')), 'store.json'))
    const office = { role: 'office' as const, techId: null, name: 'Office', userId: 'office' }
    try {
      await runAs(office, () => store.importHighLevelHistory(crmFetch([reopenEvent, keptEvent], {})))
      let boot = await store.bootstrap()
      const imported = boot.jobs.find((job) => job.id === 'job_hl_appt_reopen')
      const kept = boot.jobs.find((job) => job.id === 'job_hl_appt_kept')
      assert.equal(imported?.status, 'completed')
      assert.ok(imported?.completedAt)
      assert.equal(imported?.techId, 'tech_crowder')
      assert.equal(imported?.date, past)
      assert.equal(kept?.status, 'completed')
      await runAs(office, () => store.setStatus(kept!.id, 'started'))
      await runAs(office, () => store.setStatus(kept!.id, 'completed'))

      const moved = {
        ...reopenEvent,
        startTime: `${future}T15:00:00.000Z`,
        endTime: `${future}T16:00:00.000Z`,
        appointmentStatus: 'confirmed',
      }
      const keptMoved = {
        ...keptEvent,
        startTime: `${keptDay}T17:00:00.000Z`,
        endTime: `${keptDay}T18:00:00.000Z`,
        appointmentStatus: 'booked',
      }
      await store.importHighLevel(crmFetch([moved, keptMoved], {
        contact_reopen: [`EAS job job_hl_appt_reopen\nstatus: completed\npayment: unpaid`],
        contact_kept: [`EAS job job_hl_appt_kept\nstatus: completed\npayment: unpaid`],
      }))
      boot = await store.bootstrap()
      const reopened = boot.jobs.find((job) => job.id === 'job_hl_appt_reopen')
      const stayed = boot.jobs.find((job) => job.id === 'job_hl_appt_kept')
      assert.equal(reopened?.status, 'scheduled')
      assert.equal(reopened?.completedAt ?? null, null)
      assert.equal(reopened?.techId, null)
      assert.equal(reopened?.payTerms ?? null, null)
      assert.equal(reopened?.date, future)
      const note = boot.activity.find((entry) => entry.jobId === reopened?.id && entry.text.includes('completed only by the history import'))
      assert.ok(note)
      assert.match(note!.text, new RegExp(past))
      assert.match(note!.text, /Reset to scheduled/)
      assert.equal(stayed?.status, 'completed')
      assert.ok(stayed?.completedAt)
      assert.equal(stayed?.date, keptDay)
    } finally {
      await store.close()
      restore(previous)
    }
  })
})
