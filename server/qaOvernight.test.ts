import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { estimateCreatePayload } from './estimatesApi.ts'
import { createSeed } from './seed.ts'

describe('Overnight QA regression checks', () => {
  test('estimateCreatePayload keeps customer Gmail addresses and only strips enterprisescrowder', () => {
    const seed = createSeed('2026-12-28')
    const job = seed.jobs[0]
    const customer = { ...seed.customers.find((c) => c.id === job.customerId)!, email: 'customer.name@gmail.com' }
    const payload = estimateCreatePayload(seed, job, customer)
    assert.equal(payload.contact.email, 'customer.name@gmail.com')

    const blockedCustomer = { ...customer, email: 'enterprisescrowder@gmail.com' }
    const blockedPayload = estimateCreatePayload(seed, job, blockedCustomer)
    assert.equal(blockedPayload.contact.email, '')
  })

  test('estimateCreatePayload sends line quantity and unit_price_cents separately', () => {
    const seed = createSeed('2026-12-28')
    const job = {
      ...seed.jobs[0],
      lines: [{ ...seed.jobs[0].lines[0], name: 'Return Duct Deep Clean', quantity: 9, price: 75 }],
    }
    const customer = seed.customers.find((c) => c.id === job.customerId)!
    const payload = estimateCreatePayload(seed, job, customer)
    assert.equal(payload.line_items[0].qty, 9)
    assert.equal(payload.line_items[0].unit_price_cents, 7500)
  })
})
