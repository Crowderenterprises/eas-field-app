import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { nyDateTime, timestampNY } from '../shared/format.ts'
import { applyImportedAppointments } from './highlevelImport.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

describe('Pre-launch QA fixes', { concurrency: false }, () => {
  test('timestampNY handles DST spring-forward nonexistent hour without throwing', () => {
    const iso = timestampNY('2027-03-14', 2, 30)
    const ny = nyDateTime(new Date(iso))
    assert.equal(ny.date, '2027-03-14')
    assert.equal(ny.hour, 3)
    assert.equal(ny.minute, 30)
  })

  test('HighLevel import syncs contact edits, normalizes Georgia -> GA, and infers Mister Brush service', () => {
    const data = createSeed('2026-12-28')
    const now = new Date('2026-12-27T17:00:00.000Z')
    const start = '2026-12-28T14:00:00-05:00'
    const end = '2026-12-28T16:00:00-05:00'

    // 1. Direct appointment with full state name, then contact edit
    applyImportedAppointments(
      data,
      [{ id: 'ev_direct_1', calendarId: '3sxeoDNEVED11Veg7SZC', contactId: 'c_direct_1', startTime: start, endTime: end, title: 'Air Duct' }],
      new Map([['c_direct_1', { id: 'c_direct_1', name: 'Jane Doe', phone: '+14045550100', email: 'old@example.com', address1: '10 Main St', city: 'Atlanta', state: 'Georgia', postalCode: '30303' }]]),
      now,
      { SAMPLE_DATA: 'off' },
    )
    const cust = data.customers.find((c) => c.id === 'cust_hl_c_direct_1')
    assert.equal(cust?.state, 'GA')
    assert.equal(cust?.phone, '+14045550100')

    // Contact edited in HighLevel
    applyImportedAppointments(
      data,
      [{ id: 'ev_direct_1', calendarId: '3sxeoDNEVED11Veg7SZC', contactId: 'c_direct_1', startTime: start, endTime: end, title: 'Air Duct' }],
      new Map([['c_direct_1', { id: 'c_direct_1', name: 'Jane Smith', phone: '+14045550199', email: 'new@example.com', address1: '10 Main St', city: 'Atlanta', state: 'Georgia', postalCode: '30303' }]]),
      now,
      { SAMPLE_DATA: 'off' },
    )
    assert.equal(cust?.name, 'Jane Smith')
    assert.equal(cust?.phone, '+14045550199')
    assert.equal(cust?.email, 'new@example.com')

    // 2. Mister Brush appointments infer Air Duct & Dryer Vent from title/notes
    applyImportedAppointments(
      data,
      [
        { id: 'ev_mb_duct', calendarId: 'wEAEErenKMTa4CU0Z6ae', contactId: 'c_mb_1', startTime: start, endTime: end, title: 'Mister Brush – Air duct cleaning – Test' },
        { id: 'ev_mb_dryer', calendarId: 'wEAEErenKMTa4CU0Z6ae', contactId: 'c_mb_2', startTime: start, endTime: end, title: 'Mister Brush – Dryer vent cleaning – Test' },
      ],
      new Map([
        ['c_mb_1', { id: 'c_mb_1', name: 'MB One', tags: ['mister brush'] }],
        ['c_mb_2', { id: 'c_mb_2', name: 'MB Two', tags: ['mister brush'] }],
      ]),
      now,
      { SAMPLE_DATA: 'off' },
    )
    const ductJob = data.jobs.find((j) => j.id === 'job_hl_ev_mb_duct')
    const dryerJob = data.jobs.find((j) => j.id === 'job_hl_ev_mb_dryer')
    assert.equal(ductJob?.lines[0]?.catalogId, 'cat_duct')
    assert.equal(dryerJob?.lines[0]?.catalogId, 'cat_dryer')
  })

  test('deleteJob cleans up orphaned invoices and change orders', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-del-clean-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const boot = await store.bootstrap('owner')
      const job = boot.jobs.find((j) => j.id === 'job_helen')!
      await store.signJob(job.id, { signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' })
      await store.recordTap(job.id, { outcome: 'succeeded', amount: 100, tip: 0 })
      const before = await store.bootstrap('owner')
      assert.ok((before.invoices ?? []).some((inv) => inv.jobId === job.id))
      await store.deleteJob(job.id)
      const after = await store.bootstrap('owner')
      assert.equal((after.invoices ?? []).some((inv) => inv.jobId === job.id), false)
    } finally {
      await store.close()
    }
  })
})
