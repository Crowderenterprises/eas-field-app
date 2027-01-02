import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { applyImportedAppointments, IMPORT_CALENDARS } from './highlevelImport.ts'
import { applyCrmTagsAndNotes } from './pilotCrm.ts'
import { Store } from './store.ts'

describe('automatic syncs never mark a job completed', { concurrency: false }, () => {
  test('CRM job-completed tag and status: completed note do not complete a past-date scheduled job', async () => {
    const previous = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-no-autocomp-crm-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const data = await store.bootstrap()
      const job = data.jobs[0]
      assert.ok(job)
      // Simulate EAS-1008: a scheduled job whose appointment date is in the past,
      // previously reset from history import, on a contact that still carries the job-completed tag.
      job.status = 'scheduled'
      job.completedAt = null
      job.date = '2026-12-01'
      job.arrivedAt = null
      job.onMyWaySentAt = null
      data.crmLinks = [{ kind: 'contact', localId: job.customerId, remoteId: 'hl_contact_1008', updatedAt: '2026-12-28T00:00:00.000Z' }]

      applyCrmTagsAndNotes(
        data,
        'hl_contact_1008',
        ['mister brush', 'job-scheduled', 'job-completed'],
        [
          `EAS job ${job.id}\nstatus: completed\npayment: unpaid\nsigned: no`,
        ],
      )

      assert.equal(job.status, 'scheduled')
      assert.equal(job.completedAt, null)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
    }
  })

  test('automatic HighLevel appointment pull does not mark existing or new jobs completed on showed/completed status', async () => {
    const previous = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-no-autocomp-pull-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const data = await store.bootstrap()
      const calendar = IMPORT_CALENDARS[0]
      const existing = data.jobs[0]
      assert.ok(existing)
      existing.id = 'job_hl_appt_existing_showed'
      existing.status = 'scheduled'
      existing.completedAt = null
      existing.date = '2027-01-01'
      data.crmLinks = [
        { kind: 'contact', localId: existing.customerId, remoteId: 'hl_contact_existing', updatedAt: '2027-01-01T00:00:00.000Z' },
        { kind: 'appointment', localId: existing.id, remoteId: 'appt_existing_showed', updatedAt: '2027-01-01T00:00:00.000Z' },
      ]

      const events = [
        {
          id: 'appt_existing_showed',
          calendarId: calendar.id,
          contactId: 'hl_contact_existing',
          startTime: '2027-01-01T15:00:00-05:00',
          endTime: '2027-01-01T18:00:00-05:00',
          appointmentStatus: 'showed',
          title: 'Existing job with showed status',
        },
        {
          id: 'appt_new_completed',
          calendarId: calendar.id,
          contactId: 'hl_contact_new',
          startTime: '2027-01-02T15:00:00-05:00',
          endTime: '2027-01-02T18:00:00-05:00',
          appointmentStatus: 'completed',
          title: 'New job with completed status',
        },
      ]
      const contacts = new Map([
        ['hl_contact_existing', { id: 'hl_contact_existing', name: 'Isabella Test', phone: '7705550101', email: '', tags: ['job-completed'] }],
        ['hl_contact_new', { id: 'hl_contact_new', name: 'Rajesh Test', phone: '7705550102', email: '', tags: ['job-completed'] }],
      ])

      applyImportedAppointments(data, events, contacts, new Date('2027-01-02T10:26:53.000Z'), process.env)

      assert.equal(existing.status, 'scheduled')
      assert.equal(existing.completedAt, null)
      const created = data.jobs.find((job) => job.id === 'job_hl_appt_new_completed')
      assert.ok(created)
      assert.equal(created.status, 'scheduled')
      assert.equal(created.completedAt, null)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
    }
  })

  test('inbound HighLevel opportunity webhook with Completed stage does not complete a job', async () => {
    const previous = process.env.SAMPLE_DATA
    process.env.SAMPLE_DATA = 'on'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-no-autocomp-hook-'))
    const file = path.join(dir, 'store.json')
    const initial = new Store(file)
    try {
      const boot = await initial.bootstrap()
      const job = boot.jobs.find((entry) => entry.status === 'scheduled')
      assert.ok(job)
      const disk = JSON.parse(readFileSync(file, 'utf8')) as { crmLinks: { kind: string; localId: string; remoteId: string; updatedAt: string }[] }
      disk.crmLinks.push({ kind: 'opportunity', localId: job.id, remoteId: 'opp_completed_test', updatedAt: '2026-12-01T00:00:00.000Z' })
      writeFileSync(file, JSON.stringify(disk))

      const store = await Store.open(file)
      await store.receiveHighLevel('', {
        id: 'evt_opp_completed_1',
        type: 'OpportunityStageUpdate',
        opportunityId: 'opp_completed_test',
        stage: 'Completed',
        updatedAt: '2027-01-02T10:26:53.000Z',
      }, true)

      const after = await store.bootstrap()
      const updated = after.jobs.find((entry) => entry.id === job.id)
      assert.equal(updated?.status, 'scheduled')
      assert.equal(updated?.completedAt ?? null, null)
    } finally {
      if (previous == null) delete process.env.SAMPLE_DATA
      else process.env.SAMPLE_DATA = previous
    }
  })
})
