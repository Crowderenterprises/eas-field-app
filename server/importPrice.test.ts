import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  applyImportedAppointments,
  bookedAmountInText,
  openOpportunityForContact,
  resolveBookedPrice,
  untouchedImportLine,
} from './highlevelImport.ts'
import { createSeed } from './seed.ts'

const MB = 'wEAEErenKMTa4CU0Z6ae'
const now = new Date('2026-12-28T21:00:00.000Z')

function fresh() {
  const data = createSeed('2026-12-28')
  data.jobs = []
  data.customers = []
  data.crmLinks = []
  data.payments = []
  return data
}

const andre = {
  id: 'ev_andre',
  calendarId: MB,
  contactId: 'c_andre',
  startTime: '2026-12-29T09:00:00-05:00',
  endTime: '2026-12-29T11:00:00-05:00',
  title: 'Mister Brush – Dryer vent ($79) – Andre Gibbs',
  notes: 'Andre Gibbs. Phone: (678) 300-7511. Service: Dryer vent $79. Price not set; quote at the house. Arrival window 9–11 AM ET.',
}
const james = {
  id: 'ev_james',
  calendarId: MB,
  contactId: 'c_james',
  startTime: '2026-12-29T10:00:00-05:00',
  endTime: '2026-12-29T13:00:00-05:00',
  title: 'Mister Brush – Air duct ($139 coupon) – James Thomas',
  notes: 'James Thomas. Service: Air duct $139 coupon. Office note: five units. Price not set. Arrival window 10 AM–1 PM ET.',
}

describe('imported job booked price', () => {
  test('dollar amounts are read from titles and notes, coupon is detected, estimates are ignored', () => {
    assert.deepEqual(bookedAmountInText(andre.title + '\n' + andre.notes), { amount: 79, coupon: false })
    assert.deepEqual(bookedAmountInText(james.title + '\n' + james.notes), { amount: 139, coupon: true })
    assert.deepEqual(bookedAmountInText('Chimney Cleaning $169 Coupon\nEstimate: EST-1027 $2,303.19'), { amount: 169, coupon: true })
    assert.equal(bookedAmountInText('Price not set; quote at the house'), null)
    assert.equal(bookedAmountInText('Dryer $79 or duct $139'), null)
  })

  test('price source order: opportunity value, then note, then calendar, then catalog', () => {
    const opp = { id: 'o1', contactId: 'c1', status: 'open', monetaryValue: 149, name: 'Chimney $149 coupon' }
    assert.deepEqual(
      resolveBookedPrice({ opportunity: opp, appointmentText: 'Dryer vent $79', calendarPrice: 69 }),
      { price: 79, coupon: false, source: 'note', conflict: true },
    )
    assert.deepEqual(
      resolveBookedPrice({ opportunity: { ...opp, name: 'Chimney' }, appointmentText: 'Chimney sweep', calendarPrice: 129 }),
      { price: 149, coupon: false, source: 'opportunity', conflict: false },
    )
    assert.deepEqual(
      resolveBookedPrice({ opportunity: { ...opp, monetaryValue: 0, name: 'Andre $79' }, appointmentText: 'Dryer vent $79', calendarPrice: null }),
      { price: 79, coupon: false, source: 'note', conflict: false },
    )
    assert.deepEqual(
      resolveBookedPrice({ opportunity: { ...opp, monetaryValue: 0, name: 'Larry King - Dryer vent cleaning $79' }, appointmentText: 'Dryer vent', calendarPrice: 69 }),
      { price: 79, coupon: false, source: 'opportunity', conflict: false },
    )
    assert.deepEqual(
      resolveBookedPrice({ opportunity: null, appointmentText: 'Inspection', calendarPrice: 99 }),
      { price: 99, coupon: false, source: 'calendar', conflict: false },
    )
    assert.equal(resolveBookedPrice({ opportunity: null, appointmentText: 'Air duct', calendarPrice: null }), null)
  })

  test('most recent open opportunity for the contact is used', () => {
    const picked = openOpportunityForContact([
      { id: 'old', contactId: 'c1', status: 'open', monetaryValue: 10, updatedAt: '2026-12-01T00:00:00Z' },
      { id: 'won', contactId: 'c1', status: 'won', monetaryValue: 999, updatedAt: '2026-12-27T00:00:00Z' },
      { id: 'new', contactId: 'c1', status: 'open', monetaryValue: 79, updatedAt: '2026-12-20T00:00:00Z' },
      { id: 'other', contactId: 'c2', status: 'open', monetaryValue: 5, updatedAt: '2026-12-28T00:00:00Z' },
    ], 'c1')
    assert.equal(picked?.id, 'new')
  })

  test('new Mister Brush imports use the booked note price and keep coupon in the line name', () => {
    const data = fresh()
    applyImportedAppointments(data, [andre, james], new Map([
      ['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }],
      ['c_james', { id: 'c_james', name: 'James Thomas', tags: ['mister brush'] }],
    ]), now, { SAMPLE_DATA: 'off' }, {
      opportunities: [
        { id: 'KCmhWdVs7II7yLnAtDLY', contactId: 'c_andre', status: 'open', monetaryValue: 0, name: 'Andre Gibbs - Dryer vent $79 (Mister Brush)' },
        { id: 'UZyEaaAa4s8lRaZCWORe', contactId: 'c_james', status: 'open', monetaryValue: 0, name: 'James Thomas - Air duct $139 coupon (Mister Brush)' },
      ],
    })
    const a = data.jobs.find((job) => job.id === 'job_hl_ev_andre')!
    const j = data.jobs.find((job) => job.id === 'job_hl_ev_james')!
    assert.equal(a.lines[0].price, 79)
    assert.equal(a.lines[0].catalogId, 'cat_dryer')
    assert.equal(a.lines[0].changedFromStandard, true)
    assert.equal(j.lines[0].price, 139)
    assert.equal(j.lines[0].name, 'Air duct cleaning ($139 coupon)')
    assert.equal(j.lines[0].changedFromStandard, true)
  })

  test('opportunity value wins over the calendar price when the appointment names no price', () => {
    const data = fresh()
    applyImportedAppointments(data, [{
      id: 'ev_opp', calendarId: 'CNxLh9BFTMyTKqOI1mZh', contactId: 'c_opp',
      startTime: '2026-12-30T09:00:00-05:00', endTime: '2026-12-30T10:00:00-05:00', title: 'Dryer vent',
    }], new Map([['c_opp', { id: 'c_opp', name: 'Opp Customer' }]]), now, { SAMPLE_DATA: 'off' }, {
      opportunities: [{ id: 'o_opp', contactId: 'c_opp', status: 'open', monetaryValue: 85, name: 'Dryer vent' }],
    })
    assert.equal(data.jobs[0].lines[0].price, 85)
    assert.equal(data.jobs[0].lines[0].changedFromStandard, true)
  })

  test('calendar price is used when there is no opportunity value or note price', () => {
    const data = fresh()
    applyImportedAppointments(data, [{
      id: 'ev_cal', calendarId: 'CNxLh9BFTMyTKqOI1mZh', contactId: 'c_cal',
      startTime: '2026-12-30T09:00:00-05:00', endTime: '2026-12-30T10:00:00-05:00', title: 'Dryer vent',
    }], new Map([['c_cal', { id: 'c_cal', name: 'Cal Customer' }]]), now, { SAMPLE_DATA: 'off' })
    assert.equal(data.jobs[0].lines[0].price, 69)
  })

  test('an untouched imported default is corrected on the next pull, and an edited line is left alone', () => {
    const data = fresh()
    const contacts = new Map([
      ['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }],
      ['c_james', { id: 'c_james', name: 'James Thomas', tags: ['mister brush'] }],
    ])
    // Imported before the fix: catalog prices.
    applyImportedAppointments(data, [
      { ...andre, title: 'Mister Brush Appointment', notes: 'Dryer vent cleaning' },
      { ...james, title: 'Mister Brush Appointment', notes: 'Air duct cleaning' },
    ], contacts, now, { SAMPLE_DATA: 'off' })
    const a = data.jobs.find((job) => job.id === 'job_hl_ev_andre')!
    const j = data.jobs.find((job) => job.id === 'job_hl_ev_james')!
    assert.equal(a.lines[0].price, 129)
    assert.equal(j.lines[0].price, 349)
    assert.equal(untouchedImportLine(data, a), true)

    // Office edited James in the app to a different price.
    j.lines[0].price = 150
    j.lines[0].changedFromStandard = true

    const result = applyImportedAppointments(data, [andre, james], contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(a.lines[0].price, 79)
    assert.equal(a.lines[0].changedFromStandard, true)
    assert.equal(j.lines[0].price, 150)
    assert.ok(result.updated >= 1)

    // A second pull changes nothing.
    const before = JSON.stringify(data.jobs.map((job) => job.lines))
    applyImportedAppointments(data, [andre, james], contacts, now, { SAMPLE_DATA: 'off' })
    assert.equal(JSON.stringify(data.jobs.map((job) => job.lines)), before)
  })

  test('disagreeing CRM sources, cancelled, signed, and paid jobs are not corrected', () => {
    const data = fresh()
    const isabella = {
      id: 'ev_isa', calendarId: MB, contactId: 'c_isa',
      startTime: '2027-01-01T11:00:00-05:00', endTime: '2027-01-01T14:00:00-05:00',
      title: 'Mister Brush – Chimney Cleaning $169 Coupon – Isabella Aguilar',
      notes: 'Service: Chimney Cleaning $169 Coupon\nEstimate: EST-1027 $2,303.19',
    }
    const contacts = new Map([['c_isa', { id: 'c_isa', name: 'Isabella Aguilar', tags: ['mister brush'] }]])
    applyImportedAppointments(data, [{ ...isabella, title: 'Mister Brush Appointment', notes: 'Dryer vent cleaning' }], contacts, now, { SAMPLE_DATA: 'off' })
    const job = data.jobs[0]
    const before = job.lines[0].price
    applyImportedAppointments(data, [isabella], contacts, now, { SAMPLE_DATA: 'off' }, {
      opportunities: [{ id: 'o_isa', contactId: 'c_isa', status: 'open', monetaryValue: 2303.19, name: 'POSTPONED – Isabella Aguilar - Chimney coupon $169' }],
    })
    assert.equal(job.lines[0].price, before)

    const signed = fresh()
    applyImportedAppointments(signed, [{ ...andre, title: 'Mister Brush Appointment', notes: 'Dryer vent cleaning' }], new Map([['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }]]), now, { SAMPLE_DATA: 'off' })
    signed.jobs[0].paySignedAt = now.toISOString()
    applyImportedAppointments(signed, [andre], new Map([['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }]]), now, { SAMPLE_DATA: 'off' })
    assert.equal(signed.jobs[0].lines[0].price, 129)

    const cancelled = fresh()
    applyImportedAppointments(cancelled, [{ ...andre, title: 'Mister Brush Appointment', notes: 'Dryer vent cleaning' }], new Map([['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }]]), now, { SAMPLE_DATA: 'off' })
    applyImportedAppointments(cancelled, [{ ...andre, appointmentStatus: 'cancelled' }], new Map([['c_andre', { id: 'c_andre', name: 'Andre Gibbs', tags: ['mister brush'] }]]), now, { SAMPLE_DATA: 'off' })
    assert.equal(cancelled.jobs[0].lines[0].price, 129)
  })
})
