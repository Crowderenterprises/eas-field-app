import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { addDays, nyDateISO, weekRange } from '../shared/format.ts'
import { createApp } from './app.ts'
import {
  BLOCKED_CALENDAR_ID,
  fetchUpcomingAppointments,
  IMPORT_CALENDARS,
  importCalendars,
  pilotJobWindow,
} from './highlevelImport.ts'
import { runAs, scopeStore } from './access.ts'
import { CROWDER_HIGHLEVEL_USER_ID } from './officeConfig.ts'
import { Store } from './store.ts'
import type { StoreData } from '../shared/types.ts'

const DEFAULT_IDS = [
  '3sxeoDNEVED11Veg7SZC',
  'CNxLh9BFTMyTKqOI1mZh',
  'wndZ45o0L2YaCMdSUlnZ',
  '04TUmQ40zQ6XLv8jKJkw',
  'r3rZ6Zr0bDJHxKNk2vcH',
  'wEAEErenKMTa4CU0Z6ae',
]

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

type Remote = {
  id: string
  calendarId: string
  contactId: string
  startTime: string
  endTime: string
  appointmentStatus?: string
  assignedUserId?: string
  deleted?: boolean
}

function pullFetch(events: Remote[], appointments: Record<string, Remote | 404> = {}) {
  const requested: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    requested.push(url)
    assert.equal(url.includes(BLOCKED_CALENDAR_ID), false)
    if (url.includes('/calendars/events/appointments/')) {
      const id = decodeURIComponent(url.split('/calendars/events/appointments/')[1] ?? '')
      const found = appointments[id]
      if (!found || found === 404) return new Response('{}', { status: 404 })
      return new Response(JSON.stringify({ appointment: found }), { status: 200 })
    }
    if (url.includes('/calendars/events')) {
      const parsed = new URL(url)
      const calendarId = parsed.searchParams.get('calendarId')
      const start = Number(parsed.searchParams.get('startTime'))
      const end = Number(parsed.searchParams.get('endTime'))
      const page = events.filter((event) => {
        if (event.calendarId !== calendarId) return false
        const at = Date.parse(event.startTime)
        return at >= start && at <= end
      })
      return new Response(JSON.stringify({ events: page }), { status: 200 })
    }
    const contact = events.find((event) => url.includes(`/contacts/${event.contactId}`))
    if (contact && url.includes('/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    if (contact) {
      return new Response(JSON.stringify({
        contact: { id: contact.contactId, name: contact.contactId, phone: '4045550144', email: `${contact.contactId}@example.com`, address1: '10 Oak St', city: 'Atlanta', state: 'GA', postalCode: '30303', tags: [] },
      }), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }
  return { fetchImpl, requested }
}

describe('HighLevel pull window', { concurrency: false }, () => {
  test('live window keeps last week and reaches at least 8 weeks ahead', () => {
    const now = new Date('2026-12-27T17:00:00Z')
    const window = pilotJobWindow(now)
    const today = nyDateISO(now)
    const thisWeek = weekRange(today)
    assert.equal(window.startDate, addDays(thisWeek.start, -7))
    assert.equal(window.endDate >= addDays(today, 56), true)
    assert.deepEqual(importCalendars({}).map((calendar) => calendar.id), DEFAULT_IDS)
    assert.equal(IMPORT_CALENDARS.some((calendar) => String(calendar.id) === BLOCKED_CALENDAR_ID), false)
    assert.equal(IMPORT_CALENDARS.some((calendar) => calendar.id === 'wEAEErenKMTa4CU0Z6ae'), true)
    const narrowed = importCalendars({ HIGHLEVEL_CALENDAR_IDS: `CNxLh9BFTMyTKqOI1mZh, ${BLOCKED_CALENDAR_ID}` })
    assert.deepEqual(narrowed.map((calendar) => calendar.id), ['CNxLh9BFTMyTKqOI1mZh'])
  })

  test('a job booked 5 weeks out imports once, and cancel, reschedule, and app-only records stay correct', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HIGHLEVEL_CALENDAR_IDS: process.env.HIGHLEVEL_CALENDAR_IDS,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.HIGHLEVEL_SEND
    delete process.env.HIGHLEVEL_CALENDAR_IDS
    delete process.env.DATABASE_URL
    const today = nyDateISO()
    const future = addDays(today, 35)
    const moved = addDays(today, 40)
    const start = `${future}T15:00:00.000Z`
    const end = `${future}T17:00:00.000Z`
    const event: Remote = {
      id: 'appt_future',
      calendarId: '3sxeoDNEVED11Veg7SZC',
      contactId: 'contact_future',
      startTime: start,
      endTime: end,
      appointmentStatus: 'confirmed',
      assignedUserId: CROWDER_HIGHLEVEL_USER_ID,
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pull-window-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const office = { role: 'office' as const, techId: null, name: 'Office', userId: 'office' }
      const customer = await runAs(office, () => store.createCustomer({
        name: 'App Only Customer',
        phone: '(404) 555-0190',
        email: 'app.only@example.com',
        line1: '1 Peachtree St',
        city: 'Atlanta',
        zip: '30303',
      }))
      const appJob = await runAs(office, () => store.createJob({
        customerId: customer.id,
        date: addDays(today, 2),
        start: '09:00',
        end: '10:00',
        techId: null,
        catalogIds: ['cat_duct'],
      }))
      const beforeCustomer = { ...customer }
      const beforeJob = { id: appJob.id, date: appJob.date, start: appJob.start, techId: appJob.techId, status: appJob.status }

      const firstPull = pullFetch([event])
      const pulled = await fetchUpcomingAppointments(process.env, firstPull.fetchImpl)
      assert.equal(pulled.events.some((row) => row.id === 'appt_future'), true)
      assert.equal(firstPull.requested.some((url) => url.includes(BLOCKED_CALENDAR_ID)), false)
      assert.deepEqual([...new Set(firstPull.requested.filter((url) => url.includes('/calendars/events?')).map((url) => new URL(url).searchParams.get('calendarId')))].sort(), [...DEFAULT_IDS].sort())
      const window = pilotJobWindow()
      const covered = firstPull.requested
        .filter((url) => url.includes('calendarId=3sxeoDNEVED11Veg7SZC'))
        .some((url) => {
          const parsed = new URL(url)
          const at = Date.parse(start)
          return Number(parsed.searchParams.get('startTime')) <= at && Number(parsed.searchParams.get('endTime')) >= at
        })
      assert.equal(covered, true)
      assert.equal(window.endDate >= future, true)

      const first = await store.importHighLevel(firstPull.fetchImpl)
      assert.equal(first.created, 1)
      const second = await store.importHighLevel(firstPull.fetchImpl)
      assert.equal(second.created, 0)
      let boot = await store.bootstrap()
      const imported = boot.jobs.find((job) => job.id === 'job_hl_appt_future')
      assert.ok(imported)
      assert.equal(imported?.date, future)
      assert.equal(imported?.techId, null)
      assert.equal(boot.jobs.filter((job) => job.id === 'job_hl_appt_future').length, 1)
      const officeView = scopeStore(boot as unknown as StoreData, { role: 'office', techId: null, name: 'Office' })
      const techView = scopeStore(boot as unknown as StoreData, { role: 'technician', techId: 'tech_crowder', name: 'Ben' })
      assert.equal(officeView.jobs.some((job) => job.id === 'job_hl_appt_future' && !job.techId), true)
      assert.equal(techView.jobs.some((job) => job.id === 'job_hl_appt_future'), false)
      await runAs(office, () => store.updateJob('job_hl_appt_future', { techId: 'tech_crowder' }))
      await store.importHighLevel(firstPull.fetchImpl)
      boot = await store.bootstrap()
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.techId, 'tech_crowder')

      const cancelledEvent = { ...event, appointmentStatus: 'cancelled' }
      await store.importHighLevel(pullFetch([cancelledEvent]).fetchImpl)
      boot = await store.bootstrap()
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.status, 'cancelled')
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.techId, 'tech_crowder')

      const movedEvent = {
        ...event,
        startTime: `${moved}T16:00:00.000Z`,
        endTime: `${moved}T18:00:00.000Z`,
        appointmentStatus: 'confirmed',
      }
      await store.importHighLevel(pullFetch([movedEvent]).fetchImpl)
      boot = await store.bootstrap()
      const rescheduled = boot.jobs.find((job) => job.id === 'job_hl_appt_future')
      assert.equal(rescheduled?.status, 'scheduled')
      assert.equal(rescheduled?.date, moved)
      assert.equal(rescheduled?.techId, 'tech_crowder')

      const later = addDays(today, 70)
      await store.importHighLevel(pullFetch([], {
        appt_future: { ...movedEvent, startTime: `${later}T14:00:00.000Z`, endTime: `${later}T16:00:00.000Z` },
      }).fetchImpl)
      boot = await store.bootstrap()
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.date, later)
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.techId, 'tech_crowder')
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.status, 'scheduled')

      await store.importHighLevel(pullFetch([movedEvent]).fetchImpl)
      await store.importHighLevel(pullFetch([], { appt_future: 404 }).fetchImpl)
      boot = await store.bootstrap()
      assert.equal(boot.jobs.find((job) => job.id === 'job_hl_appt_future')?.status, 'cancelled')
      const keptCustomer = boot.customers.find((row) => row.id === customer.id)
      const keptJob = boot.jobs.find((job) => job.id === appJob.id)
      assert.equal(keptCustomer?.name, beforeCustomer.name)
      assert.equal(keptCustomer?.phone, beforeCustomer.phone)
      assert.equal(keptCustomer?.line1, beforeCustomer.line1)
      assert.equal(keptJob?.date, beforeJob.date)
      assert.equal(keptJob?.start, beforeJob.start)
      assert.equal(keptJob?.techId, beforeJob.techId)
      assert.equal(keptJob?.status, beforeJob.status)
      assert.equal(boot.jobs.some((job) => job.id === appJob.id), true)
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('a Mister Brush booking stays unassigned for the office and hidden from technicians', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      HIGHLEVEL_SEND: process.env.HIGHLEVEL_SEND,
      HL_NEW_JOBS_UNASSIGNED: process.env.HL_NEW_JOBS_UNASSIGNED,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    delete process.env.HIGHLEVEL_SEND
    delete process.env.HL_NEW_JOBS_UNASSIGNED
    delete process.env.DATABASE_URL
    const tomorrow = addDays(nyDateISO(), 1)
    const brush: Remote = {
      id: 'appt_brush_new',
      calendarId: 'wEAEErenKMTa4CU0Z6ae',
      contactId: 'contact_brush_new',
      startTime: `${tomorrow}T15:00:00.000Z`,
      endTime: `${tomorrow}T16:00:00.000Z`,
      appointmentStatus: 'confirmed',
      assignedUserId: CROWDER_HIGHLEVEL_USER_ID,
    }
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-brush-pull-')), 'store.json'))
    try {
      const pulled = pullFetch([brush])
      assert.equal(pulled.requested.length, 0)
      await store.importHighLevel(pulled.fetchImpl)
      assert.equal(pulled.requested.some((url) => url.includes('calendarId=wEAEErenKMTa4CU0Z6ae')), true)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id === 'job_hl_appt_brush_new')
      assert.equal(job?.techId, null)
      assert.equal(job?.source, 'mister_brush')
      const officeView = scopeStore(boot as unknown as StoreData, { role: 'office', techId: null, name: 'Office' })
      const techView = scopeStore(boot as unknown as StoreData, { role: 'technician', techId: 'tech_crowder', name: 'Ben' })
      assert.equal(officeView.jobs.some((entry) => entry.id === job?.id), true)
      assert.equal(techView.jobs.some((entry) => entry.id === job?.id), false)
      assert.equal(JSON.stringify(techView).toLowerCase().includes('mister brush'), false)
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('office can sync CRM now and a technician cannot', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'on'
    delete process.env.HIGHLEVEL_TOKEN
    delete process.env.HIGHLEVEL_LOCATION_ID
    delete process.env.DATABASE_URL
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-crm-sync-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    await store.bootstrap()
    await store.close()
    const { port, close } = await listen(file)
    try {
      const office = await fetch(`http://127.0.0.1:${port}/api/office/crm-sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'office' },
        body: '{}',
      })
      assert.equal(office.status, 200)
      const body = await office.json() as { mode: string }
      assert.equal(body.mode, 'off')
      const tech = await fetch(`http://127.0.0.1:${port}/api/office/crm-sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_crowder' },
        body: '{}',
      })
      assert.equal(tech.status, 403)
    } finally {
      await close()
      restore(previous)
    }
  })
})
