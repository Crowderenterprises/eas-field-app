import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { Store } from './store.ts'
import { jobMoney, jobPrice, lineAmount } from '../shared/selectors.ts'
import { lineTotal } from '../shared/changeOrders.ts'
import { estimateCreatePayload } from './estimatesApi.ts'
import type { Job } from '../shared/types.ts'

const office = { role: 'office' as const, techId: null, name: 'Office', userId: 'office' }

describe('quantity times unit price', { concurrency: false }, () => {
  test('9 x $75 = $675 is the line amount and the job total; missing quantity counts as 1', () => {
    assert.equal(lineAmount({ price: 75, quantity: 9 }), 675)
    assert.equal(lineAmount({ price: 75 }), 75)
    assert.equal(lineAmount({ price: 129, quantity: 1 }), 129)
    const job = { lines: [{ price: 75, quantity: 9 }, { price: 129, quantity: 1 }] } as unknown as Job
    assert.equal(jobPrice(job), 804)
    assert.equal(lineTotal([{ price: 75, quantity: 9 }]), 675)
  })

  test('saving a line with quantity 9 at $75 makes the job total $675 and the signing site gets qty 9 at $75', async () => {
    delete process.env.DATABASE_URL
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-qty-')), 'store.json'))
    const customer = await runAs(office, () => store.createCustomer({ name: 'TEST Quantity', phone: '4045550100', email: 'qty@example.com', line1: '1 Main', city: 'Atlanta', state: 'GA', zip: '30303' }))
    const job = await runAs(office, () => store.createJob({ customerId: customer.id, techId: null, date: '2026-12-28', start: '08:00', end: '08:30', lines: [{ name: 'Dryer vent cleaning', price: 129, catalogId: 'cat_dryer' }] }))
    const saved = await runAs(office, () => store.saveJobItems(job.id, [{ name: 'Return Duct Deep Clean', price: 75, quantity: 9 }]))
    assert.equal(jobPrice(saved.job), 675)
    const boot = await store.bootstrap()
    const stored = boot.jobs.find((entry) => entry.id === job.id)!
    assert.equal(jobMoney(boot, stored).balance, 675)
    const cust = boot.customers.find((entry) => entry.id === customer.id)!
    const payload = estimateCreatePayload(boot, stored, cust)
    assert.equal(payload.line_items[0]?.qty, 9)
    assert.equal(payload.line_items[0]?.unit_price_cents, 7500)
    await store.close()
  })
})
