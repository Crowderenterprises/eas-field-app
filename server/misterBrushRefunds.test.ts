import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { dashboard, jobMoney, payoutBreakdown, settlementReport, techStatement } from '../shared/selectors.ts'
import type { Job, Payment, StoreData } from '../shared/types.ts'
import { createSeed } from './seed.ts'
import { verifyStripeWebhook } from './stripeCheckout.ts'
import { Store } from './store.ts'

function makeMbStore(rate: number, amount: number, tip = 0, surcharge = 0, refundedAmount = 0): { data: StoreData; job: Job; payment: Payment } {
  const data = createSeed('2026-12-28')
  const tech = data.techs[0]
  tech.commissionRate = rate
  tech.payMode = 'percent'
  tech.tipsEnabled = true
  tech.tipSplit = 'tech'
  data.settings.misterBrushSplit = 0.5
  const job: Job = {
    ...data.jobs[0],
    id: 'job_mb_test',
    techId: tech.id,
    date: '2026-12-28',
    status: 'completed',
    source: 'mister_brush',
    paymentUnknown: false,
    payTerms: null,
    lines: [{
      id: 'line_mb',
      catalogId: 'cat_duct',
      name: 'Air duct cleaning',
      description: '',
      price: amount,
      quantity: 1,
      unit: 'job',
      standardPrice: amount,
      changedFromStandard: false,
      partsMaterials: false,
      checklist: [],
    }],
  }
  const payment: Payment = {
    id: 'pay_mb_test',
    jobId: job.id,
    method: 'card',
    status: 'succeeded',
    amount,
    tip,
    surcharge,
    surchargePercent: 0,
    refundedAmount,
    surchargeRefunded: 0,
    reference: 'pi_mb_test',
    brand: 'Visa',
    last4: '4242',
    createdAt: '2026-12-28T16:00:00.000Z',
    confirmedAt: null,
    recordedByName: 'Test',
    recordedByUserId: null,
  }
  data.jobs = [job]
  data.payments = [payment]
  data.payouts = []
  data.cashHandoffs = []
  return { data, job, payment }
}

describe('Mister Brush math, refunds, and Stripe refund webhooks', { concurrency: false }, () => {
  test('$200 Mister Brush job by Alex at 30% gives MB $100, Alex $30, owner $70', () => {
    const { data, job } = makeMbStore(0.3, 200)
    const techId = job.techId!
    const st = techStatement(data, techId)
    const settle = settlementReport(data, '2026-12-28', '2027-01-03')
    assert.equal(settle.owed, 100)
    assert.equal(st?.earned, 30)
    assert.equal(st?.lines[0]?.partner, 100)
    assert.equal(st?.lines[0]?.commissionBase, 100)
    const ownerRemainder = 200 - settle.owed - (st?.earned ?? 0)
    assert.equal(ownerRemainder, 70)
  })

  test('$200 Mister Brush job with $20 tip and $6 surcharge gives MB $100 and Alex $30 + $20 = $50', () => {
    const { data, job } = makeMbStore(0.3, 200, 20, 6)
    const techId = job.techId!
    const st = techStatement(data, techId)
    const settle = settlementReport(data, '2026-12-28', '2027-01-03')
    assert.equal(settle.owed, 100)
    assert.equal(st?.earned, 30)
    assert.equal(st?.cardTips, 20)
    assert.equal(st?.net, 50)
  })

  test('$200 Mister Brush job by Ben at 100% gives MB $100 and Ben $100', () => {
    const { data, job } = makeMbStore(1.0, 200)
    const techId = job.techId!
    const st = techStatement(data, techId)
    const settle = settlementReport(data, '2026-12-28', '2027-01-03')
    assert.equal(settle.owed, 100)
    assert.equal(st?.earned, 100)
    assert.equal(st?.net, 100)
    assert.equal(200 - settle.owed - (st?.earned ?? 0), 0)
  })

  test('refunds reduce MB share, tech commission, jobMoney paidAmount, and dashboard revenue proportionally', () => {
    const { data, job } = makeMbStore(0.3, 200, 0, 0, 50)
    const techId = job.techId!
    const st = techStatement(data, techId)
    const bd = payoutBreakdown(data, techId)
    const settle = settlementReport(data, '2026-12-28', '2027-01-03')
    const jm = jobMoney(data, job)
    const dash = dashboard(data, '2026-12-28')
    assert.equal(jm.paidAmount, 150)
    assert.equal(jm.balance, 50)
    assert.equal(settle.owed, 75)
    assert.equal(st?.earned, 22.5)
    assert.equal(bd?.refunds, 50)
    assert.equal(dash.revenue, 150)
  })

  test('cancelled Mister Brush jobs stay out of Sunday settlement report', () => {
    const { data, job } = makeMbStore(0.3, 200)
    job.status = 'cancelled'
    const settle = settlementReport(data, '2026-12-28', '2027-01-03')
    assert.equal(settle.rows.length, 0)
    assert.equal(settle.owed, 0)
  })

  test('charge.refunded webhook syncs Stripe Dashboard refunds idempotently', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-wh-refund-'))
    const store = new Store(path.join(dir, 'store.json'))
    try {
      const boot = await store.bootstrap('owner')
      const job = boot.jobs.find((j) => j.id === 'job_helen')!
      await store.signJob(job.id, { signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' })
      const paid = await store.recordTap(job.id, { outcome: 'succeeded', amount: 100, tip: 0 })
      const ref = paid.payment?.reference ?? ''
      assert.ok(ref)
      const r1 = await store.recordStripeWebhook({
        type: 'charge.refunded',
        livemode: false,
        data: { object: { id: 'ch_1', payment_intent: ref, amount_refunded: 4000, livemode: false } },
      }) as { refunded?: boolean; refundedAmount?: number }
      assert.equal(r1.refunded, true)
      assert.equal(r1.refundedAmount, 40)
      const r2 = await store.recordStripeWebhook({
        type: 'charge.refunded',
        livemode: false,
        data: { object: { id: 'ch_1', payment_intent: ref, amount_refunded: 4000, livemode: false } },
      }) as { ignored?: boolean; reason?: string }
      assert.equal(r2.ignored, true)
      assert.equal(r2.reason, 'duplicate')
    } finally {
      await store.close()
    }
  })

  test('verifyStripeWebhook supports multiple v1 signatures during secret rotation', () => {
    const secret = 'whsec_test_rotate_123'
    const now = Date.now()
    const ts = Math.floor(now / 1000)
    const body = JSON.stringify({ id: 'evt_1' })
    const goodSig = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')
    const header = `t=${ts},v1=${goodSig},v1=0000000000000000000000000000000000000000000000000000000000000000`
    assert.equal(verifyStripeWebhook(body, header, secret, now), true)
  })
})
