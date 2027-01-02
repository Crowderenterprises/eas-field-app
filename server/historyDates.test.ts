import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { nyDateTime } from '../shared/format.ts'
import { runAs } from './access.ts'
import { CROWDER_HIGHLEVEL_USER_ID } from './officeConfig.ts'
import { highLevelWhen } from './highlevelImport.ts'
import { shiftSampleDates, Store } from './store.ts'

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

function historyFetch(startTime: string, assignedUserId = CROWDER_HIGHLEVEL_USER_ID) {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    if (url.includes('/calendars/events')) {
      const calendarId = new URL(url).searchParams.get('calendarId')
      if (calendarId !== '04TUmQ40zQ6XLv8jKJkw') return new Response(JSON.stringify({ events: [] }), { status: 200 })
      return new Response(JSON.stringify({
        events: [{
          id: 'R9vgnSfPAnjOvUZk3fnF',
          calendarId,
          contactId: 'contact_chandra',
          assignedUserId,
          startTime,
          endTime: startTime,
          appointmentStatus: 'confirmed',
          title: 'Inspection',
        }],
      }), { status: 200 })
    }
    if (url.includes('/contacts/contact_chandra')) {
      return new Response(JSON.stringify({ contact: { id: 'contact_chandra', name: 'Chandra Vargas', phone: '', email: '', tags: [] } }), { status: 200 })
    }
    if (url.includes('/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
    if (url.includes('/invoices/')) return new Response(JSON.stringify({ invoices: [] }), { status: 200 })
    return new Response('{}', { status: 404 })
  }
  return fetchImpl
}

describe('imported appointment dates', { concurrency: false }, () => {
  test('HighLevel start times keep the America/New_York calendar day', () => {
    const offset = highLevelWhen('2026-08-29T09:00:00-04:00')
    const winter = highLevelWhen('2026-12-12T14:00:00-05:00')
    const dateOnly = highLevelWhen('2026-08-30')
    const wall = highLevelWhen('2026-08-29T09:00:00')
    assert.ok(offset && winter && dateOnly && wall)
    assert.equal(nyDateTime(offset!).date, '2026-08-29')
    assert.equal(nyDateTime(winter!).date, '2026-12-12')
    assert.equal(nyDateTime(dateOnly!).date, '2026-08-30')
    assert.equal(nyDateTime(wall!).date, '2026-08-29')
    assert.equal(nyDateTime(wall!).hour, 9)
  })

  test('history import maps the HighLevel user, keeps an office assignment, and a second import changes nothing', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    process.env.OFFICE_CONFIG = JSON.stringify({
      techs: [
        { id: 'tech_crowder', name: 'Ben', highlevelUserId: CROWDER_HIGHLEVEL_USER_ID },
        { id: 'tech_marcus', name: 'Marcus Hale', highlevelUserId: 'hl-marcus' },
      ],
    })
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-history-dates-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    try {
      const fetchImpl = historyFetch('2026-08-29T09:00:00-04:00')
      const first = await runAs(office, () => store.importHighLevelHistory(fetchImpl))
      assert.equal(first.created, 1)
      const imported = (await store.bootstrap()).jobs.find((job) => job.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')
      assert.equal(imported?.date, '2026-08-29')
      assert.equal(imported?.start, '09:00')
      assert.equal(imported?.techId, 'tech_crowder')
      await runAs(office, () => store.updateJob(imported!.id, { techId: 'tech_marcus' }))
      const updatedAt = (await store.bootstrap()).jobs.find((job) => job.id === imported!.id)?.updatedAt
      const second = await runAs(office, () => store.importHighLevelHistory(fetchImpl))
      assert.equal(second.created, 0)
      assert.equal(second.updated, 0)
      const again = (await store.bootstrap()).jobs.find((job) => job.id === imported!.id)
      assert.equal(again?.date, '2026-08-29')
      assert.equal(again?.techId, 'tech_marcus')
      assert.equal(again?.updatedAt, updatedAt)
    } finally {
      await store.close()
      restore(previous)
    }
  })

  test('boot moves a wrong imported date back to HighLevel and leaves the technician', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      OFFICE_CONFIG: process.env.OFFICE_CONFIG,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    delete process.env.OFFICE_CONFIG
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-history-correct-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    const fetchImpl = historyFetch('2026-08-29T09:00:00-04:00')
    try {
      await runAs(office, () => store.importHighLevelHistory(fetchImpl))
      const job = (await store.bootstrap()).jobs.find((entry) => entry.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')!
      await runAs(office, () => store.updateJob(job.id, { date: '2026-08-30', techId: 'tech_crowder' }))
      const corrected = await store.correctImportedJobDates(fetchImpl)
      assert.equal(corrected.changed, 1)
      const fixed = (await store.bootstrap()).jobs.find((entry) => entry.id === job.id)
      assert.equal(fixed?.date, '2026-08-29')
      assert.equal(fixed?.techId, 'tech_crowder')
      const again = await store.correctImportedJobDates(fetchImpl)
      assert.equal(again.changed, 0)
      assert.equal((await store.bootstrap()).jobs.find((entry) => entry.id === job.id)?.date, '2026-08-29')
    } finally {
      restore(previous)
    }
  })

  test('live data does not slide job dates forward with the sample calendar', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
    }
    process.env.SAMPLE_DATA = 'off'
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-live-noshift-'))
    const store = new Store(path.join(dir, 'store.json'))
    const office = { role: 'office' as const, techId: null, name: 'Office' }
    try {
      await runAs(office, () => store.importHighLevelHistory(historyFetch('2026-08-29T09:00:00-04:00')))
      const before = (await store.bootstrap()).jobs.find((job) => job.id === 'job_hl_R9vgnSfPAnjOvUZk3fnF')
      assert.equal(before?.date, '2026-08-29')
      const live = { anchorDate: '2026-08-29', jobs: [{ date: '2026-08-29' }] }
      assert.equal(shiftSampleDates(live as never), false)
      assert.equal(live.jobs[0].date, '2026-08-29')
      assert.equal((await store.bootstrap()).jobs.find((job) => job.id === before!.id)?.date, '2026-08-29')
    } finally {
      await store.close()
      restore(previous)
    }
  })
})
