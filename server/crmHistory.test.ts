import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { directionLinks } from '../shared/format.ts'
import { dashboard, jobMoney } from '../shared/selectors.ts'
import { scopeStore } from './access.ts'
import { defaultRouteDate, routeStripDays } from '../shared/routeDays.ts'
import { needsGeocode } from '../shared/routeMap.ts'
import { applyCrmTagsAndNotes, restoreImportedCompletions } from './pilotCrm.ts'
import { BLOCKED_CALENDAR_ID, fetchHistoryAppointments, HISTORY_START, IMPORT_CALENDARS } from './highlevelImport.ts'
import { resetRouteLookup, setRouteFetch } from './routeLookup.ts'
import { Store } from './store.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

describe('CRM history import', { concurrency: false }, () => {
  test('route strip covers this week and next week and jumps forward when today is empty', () => {
    const days = routeStripDays('2026-12-27')
    assert.equal(days.length, 14)
    assert.equal(days[0], '2026-12-21')
    assert.equal(days[13], '2027-01-03')
    assert.equal(defaultRouteDate('2026-12-27', ['2026-12-27', '2026-12-29']), '2026-12-27')
    assert.equal(defaultRouteDate('2026-12-27', ['2026-12-29', '2026-12-28']), '2026-12-28')
    assert.equal(defaultRouteDate('2026-12-27', ['2026-12-20']), '2026-12-27')
    const links = directionLinks('QQQQ Not A Real Street, Nowhere, GA 00000', { lat: 33.755, lng: -84.39 })
    assert.match(links.waze, /q=/)
    assert.equal(links.waze.includes('33.755'), false)
  })

  test('history import links past jobs, marks pay, and does not duplicate', async () => {
    const previous = {
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
    }
    process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
    process.env.HIGHLEVEL_LOCATION_ID = 'Dbs7UaJZQxQa9Id1tniu'
    process.env.SAMPLE_DATA = 'off'
    const requested: string[] = []
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      requested.push(url)
      assert.equal(url.includes(BLOCKED_CALENDAR_ID), false)
      if (url.includes('/calendars/events')) {
        const calendarId = new URL(url).searchParams.get('calendarId')
        if (calendarId === 'CNxLh9BFTMyTKqOI1mZh') {
          return new Response(JSON.stringify({
            events: [
              { id: 'appt_past_paid', calendarId, contactId: 'contact_paid', startTime: '2026-03-15T15:00:00.000Z', endTime: '2026-03-15T16:00:00.000Z', appointmentStatus: 'confirmed', title: 'Past paid' },
              { id: 'appt_past_unknown', calendarId, contactId: 'contact_unknown', startTime: '2026-03-16T15:00:00.000Z', endTime: '2026-03-16T16:00:00.000Z', appointmentStatus: 'showed', title: 'Past unknown' },
              { id: 'appt_cancel', calendarId, contactId: 'contact_cancel', startTime: '2026-03-17T15:00:00.000Z', endTime: '2026-03-17T16:00:00.000Z', appointmentStatus: 'cancelled', title: 'Cancelled' },
              { id: 'appt_noshow', calendarId, contactId: 'contact_noshow', startTime: '2026-03-18T15:00:00.000Z', endTime: '2026-03-18T16:00:00.000Z', appointmentStatus: 'noshow', title: 'No show' },
            ],
          }), { status: 200 })
        }
        if (calendarId === 'wEAEErenKMTa4CU0Z6ae') {
          return new Response(JSON.stringify({
            events: [{ id: 'appt_brush_past', calendarId, contactId: 'contact_brush', startTime: '2026-04-02T15:00:00.000Z', endTime: '2026-04-02T16:00:00.000Z', appointmentStatus: 'showed', title: 'Brush' }],
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ events: [] }), { status: 200 })
      }
      if (url.includes('/contacts/contact_paid/notes')) return new Response(JSON.stringify({ notes: [{ body: 'paid-zelle' }] }), { status: 200 })
      if (url.includes('/contacts/contact_paid')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_paid', name: 'Paid Past', phone: '4045550199', email: 'paid@example.com', address1: '3422 Chelsea Park Ln Apt D', city: 'Norcross', state: 'GA', postalCode: '30092', tags: ['paid-zelle'] } }), { status: 200 })
      }
      if (url.includes('/contacts/contact_unknown/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
      if (url.includes('/contacts/contact_unknown')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_unknown', name: 'Unknown Past', phone: '4045550188', email: 'unknown@example.com', address1: '1 Main St', city: 'Atlanta', state: 'GA', postalCode: '30303', tags: [] } }), { status: 200 })
      }
      if (url.includes('/contacts/contact_cancel')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_cancel', name: 'Cancel Past', phone: '', email: '', tags: [] } }), { status: 200 })
      }
      if (url.includes('/contacts/contact_noshow')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_noshow', name: 'Noshow Past', phone: '', email: '', tags: [] } }), { status: 200 })
      }
      if (url.includes('/contacts/contact_brush/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
      if (url.includes('/contacts/contact_brush')) {
        return new Response(JSON.stringify({ contact: { id: 'contact_brush', name: 'Brush Past', phone: '4045550177', email: 'brush@example.com', tags: ['mister brush'] } }), { status: 200 })
      }
      if (url.includes('/invoices/')) {
        return new Response(JSON.stringify({
          invoices: [{ _id: 'inv_paid', status: 'paid', amountPaid: 69, total: 69, issueDate: '2026-03-15', contactDetails: { id: 'contact_paid' } }],
        }), { status: 200 })
      }
      if (url.includes('/contacts/') && url.includes('/notes')) return new Response(JSON.stringify({ notes: [] }), { status: 200 })
      return new Response('{}', { status: 404 })
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-history-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const pulled = await fetchHistoryAppointments(process.env, fetchImpl, new Date('2026-12-27T16:00:00Z'))
      assert.equal(pulled.requested.some((url) => url.includes(BLOCKED_CALENDAR_ID)), false)
      assert.equal(pulled.requested.filter((url) => url.includes('/calendars/events')).length > IMPORT_CALENDARS.length, true)
      assert.equal(pulled.events.some((event) => event.id === 'appt_past_paid'), true)
      assert.equal(IMPORT_CALENDARS.some((calendar) => String(calendar.id) === BLOCKED_CALENDAR_ID), false)
      const first = await store.importHighLevelHistory(fetchImpl)
      assert.equal(first.mode, 'imported')
      assert.equal(first.created, 5)
      const second = await store.importHighLevelHistory(fetchImpl)
      assert.equal(second.created, 0)
      assert.equal(second.updated, 0)
      const boot = await store.bootstrap()
      const paid = boot.jobs.find((job) => job.id === 'job_hl_appt_past_paid')
      const unknown = boot.jobs.find((job) => job.id === 'job_hl_appt_past_unknown')
      const cancelled = boot.jobs.find((job) => job.id === 'job_hl_appt_cancel')
      const noshow = boot.jobs.find((job) => job.id === 'job_hl_appt_noshow')
      const brush = boot.jobs.find((job) => job.id === 'job_hl_appt_brush_past')
      assert.equal(paid?.status, 'completed')
      assert.equal(jobMoney(boot, paid!).state, 'paid')
      assert.equal(unknown?.status, 'completed')
      assert.equal(jobMoney(boot, unknown!).state, 'unknown')
      assert.equal(jobMoney(boot, unknown!).balance > 0, true)
      assert.equal(cancelled?.status, 'cancelled')
      assert.equal(noshow?.status, 'cancelled')
      assert.equal(brush?.source, 'mister_brush')
      const brushCustomer = boot.customers.find((customer) => customer.id === brush?.customerId)
      assert.match(brushCustomer?.notes ?? '', /Mister Brush/)
      assert.equal(brushCustomer?.phone, '4045550177')
      assert.equal(brushCustomer?.email, '')
      const listed = await store.searchCustomers('Unknown Past')
      assert.equal(listed.results[0]?.jobs.some((job) => job.id === unknown?.id), true)
      const techId = unknown?.techId
      assert.ok(techId)
      const scoped = scopeStore(boot, { role: 'technician', techId, name: 'Tech' })
      assert.equal(scoped.jobs.some((job) => job.id === unknown?.id), false)
      assert.equal(scoped.jobs.some((job) => job.id === brush?.id), false)
      const board = dashboard(boot, boot.today)
      assert.equal(board.unpaid, 0)
      assert.equal(HISTORY_START, '2026-01-01')
      const brushJob = boot.jobs.find((job) => job.id === brush?.id)
      assert.ok(brushJob?.completedAt)
      assert.equal(boot.crmLinks?.some((link) => link.kind === 'contact' && link.remoteId === 'contact_brush'), true)
      applyCrmTagsAndNotes(boot, 'contact_brush', [], [`EAS job ${brushJob!.id}\nstatus: scheduled`])
      assert.equal(boot.jobs.find((job) => job.id === brushJob!.id)?.status, 'completed')
      brushJob!.status = 'scheduled'
      assert.equal(restoreImportedCompletions(boot, '2026-12-27'), 1)
      assert.equal(brushJob!.status, 'completed')
      assert.equal(restoreImportedCompletions(boot, '2026-12-27'), 0)
    } finally {
      restore(previous)
    }
  })

  test('boot restores a past imported completion and does not repeat a paid completion note', async () => {
    const previous = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-complete-again-'))
    const file = path.join(dir, 'store.json')
    const store = new Store(file)
    try {
      const boot = await store.bootstrap()
      const past = boot.jobs.find((job) => job.id === 'job_paul')
      assert.ok(past)
      assert.equal(past!.date < boot.today, true)
      const disk = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; status: string; completedAt?: string | null; date: string }[]; activity: { jobId: string | null; text: string }[]; payments: unknown[] }
      const saved = disk.jobs.find((job) => job.id === past!.id)!
      saved.status = 'scheduled'
      saved.completedAt = '2026-12-20T16:00:00.000Z'
      writeFileSync(file, JSON.stringify(disk))
      const again = await Store.open(file)
      const restored = await again.bootstrap()
      assert.equal(restored.jobs.find((job) => job.id === past!.id)?.status, 'completed')
      const once = await again.backfillImportedCompletions()
      assert.equal(once.changed, false)

      const andre = restored.jobs.find((job) => job.id === 'job_andre')
      assert.ok(andre)
      const paidDisk = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; status: string; lines: { price: number }[] }[]; payments: unknown[] }
      const paidJob = paidDisk.jobs.find((job) => job.id === 'job_andre')!
      paidJob.status = 'started'
      const price = paidJob.lines.reduce((sum: number, line: { price: number }) => sum + line.price, 0)
      paidDisk.payments.push({
        id: 'pay_once',
        jobId: 'job_andre',
        method: 'cash',
        status: 'succeeded',
        amount: price,
        tip: 0,
        surcharge: 0,
        surchargePercent: 0,
        reference: 'CASH-ONCE',
        brand: 'Cash',
        last4: '',
        createdAt: '2026-12-26T15:00:00.000Z',
        confirmedAt: '2026-12-26T15:00:00.000Z',
        recordedByName: 'Alicia Nguyen',
        recordedByUserId: null,
      })
      writeFileSync(file, JSON.stringify(paidDisk))
      const first = await Store.open(file)
      await first.bootstrap()
      const afterFirst = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; status: string }[]; activity: { jobId: string | null; text: string }[]; crmOutbox: { jobId: string | null; kind: string }[] }
      assert.equal(afterFirst.jobs.find((job) => job.id === 'job_andre')?.status, 'completed')
      const notes = afterFirst.activity.filter((entry) => entry.jobId === 'job_andre' && entry.text === 'Paid job marked completed.')
      const posts = afterFirst.crmOutbox.filter((entry) => entry.jobId === 'job_andre' && entry.kind === 'job_completed')
      assert.equal(notes.length, 1)
      assert.equal(posts.length, 1)
      afterFirst.jobs.find((job) => job.id === 'job_andre')!.status = 'started'
      writeFileSync(file, JSON.stringify(afterFirst))
      const second = await Store.open(file)
      await second.bootstrap()
      const afterSecond = JSON.parse(readFileSync(file, 'utf8')) as typeof afterFirst
      assert.equal(afterSecond.jobs.find((job) => job.id === 'job_andre')?.status, 'completed')
      assert.equal(afterSecond.activity.filter((entry) => entry.jobId === 'job_andre' && entry.text === 'Paid job marked completed.').length, 1)
      assert.equal(afterSecond.crmOutbox.filter((entry) => entry.jobId === 'job_andre' && entry.kind === 'job_completed').length, 1)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
    }
  })

  test('placeholder customers geocode onto the customer and a saved home is left alone', async () => {
    const previous = { GEOCODE: process.env.GEOCODE, SAMPLE_DATA: process.env.SAMPLE_DATA }
    process.env.SAMPLE_DATA = 'on'
    process.env.GEOCODE = 'off'
    resetRouteLookup()
    let calls = 0
    let agent = ''
    setRouteFetch(async (input, init) => {
      calls += 1
      const headers = init?.headers
      agent = headers instanceof Headers ? (headers.get('user-agent') ?? '') : String((headers as Record<string, string> | undefined)?.['user-agent'] ?? '')
      const url = String(input)
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(JSON.stringify([{ lat: '33.9412', lon: '-84.2135' }]), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    })
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-geo-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const created = await store.createCustomer({
        name: 'Chelsea',
        line1: '3422 Chelsea Park Ln Apt D',
        city: 'Norcross',
        zip: '30092',
        neighborhood: 'Norcross',
      })
      assert.equal(needsGeocode(created.lat, created.lng), true)
      const saved = await store.saveTechHome('tech_marcus', { homeAddress: 'Live home already saved' })
      assert.equal(saved.homeAddress, 'Live home already saved')
      const homeLat = saved.homeLat
      await store.renameOwnerTechIfNeeded()
      const disk = JSON.parse(readFileSync(path.join(dir, 'store.json'), 'utf8')) as { techs: { id: string; homeAddress?: string; homeLat?: number }[] }
      const tech = disk.techs.find((entry) => entry.id === 'tech_marcus')
      assert.equal(tech?.homeAddress, 'Live home already saved')
      assert.equal(tech?.homeLat, homeLat)
      process.env.GEOCODE = 'on'
      const filled = await store.backfillCustomerLocations()
      assert.equal(filled.updated >= 1, true)
      const after = await store.bootstrap()
      const customer = after.customers.find((entry) => entry.id === created.id)
      assert.equal(needsGeocode(customer!.lat, customer!.lng), false)
      assert.equal(customer!.lat, 33.9412)
      assert.match(customer!.geocodedAddress ?? '', /Chelsea Park/)
      const again = await store.backfillCustomerLocations()
      assert.equal(again.updated, 0)
      assert.match(agent, /ExpressAirFieldApp/)
      assert.equal(calls >= 1, true)
      const route = readFileSync(path.join(root, 'src/extras.tsx'), 'utf8')
      const map = readFileSync(path.join(root, 'src/routeMap.tsx'), 'utf8')
      assert.match(route, /route-day-strip/)
      assert.match(route, /route-no-home/)
      assert.match(route, /Unknown location/)
      assert.match(route, /\/office\/team/)
      assert.match(map, /needsGeocode\(found\.lat, found\.lng\)/)
      assert.equal(map.includes('Fall through to any stored point'), false)
    } finally {
      restore(previous)
      resetRouteLookup()
    }
  })
})
