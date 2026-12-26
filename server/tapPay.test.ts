import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { jobMoney } from '../shared/selectors.ts'
import { androidTerminalIntent, STRIPE_TERMINAL_APP_STORE, terminalIosUrl } from '../shared/stripeApps.ts'
import { tapDescription, tapReference } from '../shared/tapPay.ts'
import type { Job, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'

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

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body }
}

async function withWebhook(run: (base: string, send: (event: unknown) => Promise<{ status: number; body: Record<string, unknown> }>) => Promise<void>) {
  const previous = process.env.STRIPE_WEBHOOK_SECRET
  const secret = 'whsec_test_not_a_real_secret'
  process.env.STRIPE_WEBHOOK_SECRET = secret
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-'))
  const { port, close } = await listen(path.join(dir, 'store.json'))
  const base = `http://127.0.0.1:${port}`
  const send = async (event: unknown) => {
    const payload = JSON.stringify(event)
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
    const res = await fetch(`${base}/api/stripe/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
      body: payload,
    })
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }
  try {
    await run(base, send)
  } finally {
    if (previous == null) delete process.env.STRIPE_WEBHOOK_SECRET
    else process.env.STRIPE_WEBHOOK_SECRET = previous
    await close()
  }
}

function presentIntent(input: { id: string; amount: number; description?: string; funding?: string; created?: number }) {
  return {
    type: 'payment_intent.succeeded',
    livemode: false,
    data: {
      object: {
        id: input.id,
        livemode: false,
        amount: Math.round(input.amount * 100),
        amount_received: Math.round(input.amount * 100),
        created: input.created ?? Math.floor(Date.now() / 1000),
        description: input.description ?? '',
        metadata: {},
        payment_method_details: {
          type: 'card_present',
          card_present: { brand: 'visa', last4: '4242', funding: input.funding ?? 'debit' },
        },
      },
    },
  }
}

function balanceOf(boot: Record<string, unknown>, jobId: string) {
  const data = boot as unknown as StoreData
  const job = data.jobs.find((entry) => entry.id === jobId) as Job
  return jobMoney(data, job).balance
}

describe('stripe terminal open links and description', () => {
  test('builds a short description and keeps the iPhone link configurable', () => {
    const description = tapDescription({
      jobId: 'job_helen',
      customerName: 'Helen Cho',
      services: ['Air duct cleaning', 'Dryer vent'],
      date: '2026-12-26',
    })
    assert.equal(description, 'EAS-helen | Helen Cho | Air duct cleaning, Dryer vent | 12/26')
    assert.equal(description.includes('470'), false)
    assert.ok(description.length <= 200)
    const long = tapDescription({
      jobId: 'job_helen',
      customerName: 'Helen Cho',
      services: ['Air duct cleaning', 'Dryer vent cleaning', 'UV light', 'AC coil cleaning', 'Chimney cap', 'Chimney sweep', 'Dryer vent brush', 'Return vent cleaning', 'Supply vent cleaning', 'Extra one', 'Extra two'],
      date: '2026-12-26',
    })
    assert.ok(long.length <= 200)
    assert.match(long, /\+\d+ more/)
    assert.equal(androidTerminalIntent(), 'intent://#Intent;package=com.stripe.standalonepos.android;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.stripe.standalonepos.android;end')
    assert.equal(terminalIosUrl(''), STRIPE_TERMINAL_APP_STORE)
    assert.equal(terminalIosUrl('stripe://'), 'stripe://')
    assert.equal(terminalIosUrl('javascript:alert(1)'), STRIPE_TERMINAL_APP_STORE)
  })

  test('the tap screen keeps the big amount and drops Copy amount', () => {
    const screen = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'flows.tsx'), 'utf8')
    assert.match(screen, /data-testid="tap-stripe-amount"/)
    assert.match(screen, /data-testid="tap-copy-description"/)
    assert.match(screen, /data-testid="tap-open-stripe-app"/)
    assert.match(screen, /In Terminal: type the amount shown above, paste into Description, then Charge\./)
    assert.equal(screen.includes('tap-copy-amount'), false)
    assert.equal(screen.includes('Copy amount'), false)
    assert.equal(screen.includes('Copied the amount.'), false)
  })
})

describe('stripe app tap to pay matching', { concurrency: false }, () => {
  test('an EAS reference matches the open job and finalizes the invoice', async () => {
    await withWebhook(async (base, send) => {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      assert.equal(tapReference('job_helen'), 'EAS-helen')
      const before = await j(`${base}/api/bootstrap`)
      const balance = balanceOf(before.body, 'job_helen')
      assert.equal(balance, 478)
      const waiting = await j(`${base}/api/jobs/job_helen/tap/status`)
      assert.equal(waiting.status, 200)
      assert.equal(waiting.body.paid, false)
      assert.equal(waiting.body.status, 'waiting')
      const matched = await send(presentIntent({ id: 'pi_tap_ref_helen', amount: balance, description: 'EAS-helen | Helen Cho | Air duct cleaning, Dryer vent | 12/26', funding: 'debit' }))
      assert.equal(matched.status, 200)
      assert.equal(matched.body.matched, true)
      assert.equal(matched.body.jobId, 'job_helen')
      const after = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
      const paid = await j(`${base}/api/jobs/job_helen/tap/status`)
      assert.equal(paid.body.paid, true)
      assert.equal(paid.body.status, 'paid')
      const payment = (after.body.payments as { jobId: string; reference: string; method: string; surcharge: number }[]).find((row) => row.reference === 'pi_tap_ref_helen')
      assert.equal(payment?.jobId, 'job_helen')
      assert.equal(payment?.method, 'tap_to_pay')
      assert.equal(payment?.surcharge, 0)
      const invoice = (after.body.invoices as { jobId: string; paymentId: string }[]).find((row) => row.jobId === 'job_helen')
      assert.ok(invoice)
      const audit = await j(`${base}/api/audit`)
      assert.equal(audit.status, 200)
      assert.equal((audit.body as unknown as { detail: string }[]).some((row) => row.detail.includes('pi_tap_ref_helen')), true)
    })
  })

  test('one exact amount within 30 minutes matches the assigned open job at the plain job price', async () => {
    const previous = process.env.SURCHARGE_ENABLED
    process.env.SURCHARGE_ENABLED = 'true'
    try {
    await withWebhook(async (base, send) => {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const before = await j(`${base}/api/bootstrap`)
      const data = before.body as unknown as StoreData
      const today = String(before.body.today)
      const balance = balanceOf(before.body, 'job_helen')
      const charged = balance
      const sameDay = data.jobs.filter((job) => {
        if (!job.techId || job.date !== today) return false
        const open = jobMoney(data, job).balance
        return open > 0 && Math.abs(open - charged) < 0.001
      })
      assert.equal(sameDay.length, 1)
      assert.equal(sameDay[0].id, 'job_helen')
      const prepared = await j(`${base}/api/jobs/job_helen/tap/prepare`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0, cardChoice: 'credit' }),
      })
      assert.equal(prepared.status, 200)
      assert.equal(prepared.body.feeCents, 0)
      const matched = await send(presentIntent({ id: 'pi_tap_amount_helen', amount: charged, funding: 'credit' }))
      assert.equal(matched.status, 200)
      assert.equal(matched.body.matched, true)
      assert.equal(matched.body.jobId, 'job_helen')
      const after = await j(`${base}/api/bootstrap`)
      const payment = (after.body.payments as { reference: string; amount: number; surcharge: number }[]).find((row) => row.reference === 'pi_tap_amount_helen')
      assert.equal(payment?.amount, balance)
      assert.equal(payment?.surcharge, 0)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
      assert.equal((after.body.invoices as { jobId: string }[]).some((row) => row.jobId === 'job_helen'), true)
    })
    } finally {
      if (previous == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previous
    }
  })

  test('an ambiguous amount goes to unmatched payments and the office can attach it', async () => {
    await withWebhook(async (base, send) => {
      const before = await j(`${base}/api/bootstrap`)
      const today = String(before.body.today)
      const first = await j(`${base}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerId: 'cust_ruth', techId: 'tech_marcus', date: today, start: '16:00', end: '17:00', catalogIds: ['cat_inspect'] }),
      })
      const second = await j(`${base}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerId: 'cust_chris', techId: 'tech_alicia', date: today, start: '16:30', end: '17:30', catalogIds: ['cat_inspect'] }),
      })
      assert.equal(first.status, 200)
      assert.equal(second.status, 200)
      const firstId = String(first.body.id)
      const secondId = String(second.body.id)
      const signBody = JSON.stringify({ signatureName: 'Sample Customer', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' })
      await j(`${base}/api/jobs/${firstId}/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: signBody })
      await j(`${base}/api/jobs/${secondId}/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: signBody })
      const unmatchedBefore = ((before.body.unmatchedPayments as unknown[]) ?? []).length
      const sent = await send(presentIntent({ id: 'pi_tap_ambiguous', amount: 149, funding: 'debit' }))
      assert.equal(sent.status, 200)
      assert.equal(sent.body.matched, false)
      const listed = await j(`${base}/api/unmatched`)
      assert.equal(listed.status, 200)
      const rows = listed.body as unknown as { id: string; stripePaymentId: string; amount: number }[]
      assert.equal(rows.length, unmatchedBefore + 1)
      const row = rows.find((entry) => entry.stripePaymentId === 'pi_tap_ambiguous')
      assert.ok(row)
      assert.equal(row?.amount, 149)
      const stillOpen = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(stillOpen.body, firstId), 149)
      assert.equal(balanceOf(stillOpen.body, secondId), 149)
      const audit = await j(`${base}/api/audit`)
      assert.equal((audit.body as unknown as { detail: string }[]).some((entry) => entry.detail.includes('pi_tap_ambiguous') && entry.detail.includes('Unmatched')), true)
      const attached = await j(`${base}/api/unmatched/${row!.id}/attach`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jobId: firstId }),
      })
      assert.equal(attached.status, 200)
      const paid = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(paid.body, firstId), 0)
      assert.equal(balanceOf(paid.body, secondId), 149)
      const fallback = await j(`${base}/api/jobs/${secondId}/payments/tap-office`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stripePaymentId: 'pi_tap_office_fallback' }),
      })
      assert.equal(fallback.status, 200)
      const done = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(done.body, secondId), 0)
    })
  })

  test('a duplicate payment id is ignored', async () => {
    await withWebhook(async (base, send) => {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const event = presentIntent({ id: 'pi_tap_dup_helen', amount: 478, description: 'EAS-helen', funding: 'debit' })
      const first = await send(event)
      assert.equal(first.status, 200)
      assert.equal(first.body.matched, true)
      const second = await send(event)
      assert.equal(second.status, 200)
      assert.equal(second.body.ignored, true)
      assert.equal(second.body.reason, 'duplicate')
      const charge = await send({
        type: 'charge.succeeded',
        livemode: false,
        data: {
          object: {
            id: 'ch_tap_dup_helen',
            livemode: false,
            amount: 47800,
            created: Math.floor(Date.now() / 1000),
            description: 'EAS-helen',
            payment_intent: 'pi_tap_dup_helen',
            metadata: {},
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding: 'debit' } },
          },
        },
      })
      assert.equal(charge.status, 200)
      assert.equal(charge.body.ignored, true)
      const after = await j(`${base}/api/bootstrap`)
      const payments = (after.body.payments as { reference: string }[]).filter((row) => row.reference === 'pi_tap_dup_helen')
      assert.equal(payments.length, 1)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
    })
  })
})
