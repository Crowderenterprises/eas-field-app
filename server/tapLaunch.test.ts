import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { creditSurchargeAmount, surchargePlanFromEnv } from '../shared/billing.ts'
import { buildPaymentForStripeLink, tapCallbackUrl, tapLaunchDescription, tapLaunchTotals } from '../shared/paymentForStripe.ts'
import { jobMoney } from '../shared/selectors.ts'
import type { Job, StoreData } from '../shared/types.ts'
import { createApp } from './app.ts'
import { tapIdsFromCallback } from './stripeCheckout.ts'

const testKey = ['sk', 'test', 'not-a-real-secret'].join('_')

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

function balanceOf(boot: Record<string, unknown>, jobId: string) {
  const data = boot as unknown as StoreData
  const job = data.jobs.find((entry) => entry.id === jobId) as Job
  return jobMoney(data, job).balance
}

describe('payment for stripe link builder', () => {
  test('encodes the description, metadata, and callback, and uses cents', () => {
    const plan = surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01' })
    const credit = tapLaunchTotals(478, 47.8, 'credit', plan)
    assert.equal(credit.fee, 0)
    assert.equal(credit.feeCents, 0)
    assert.equal(credit.tipCents, 4780)
    assert.equal(credit.amountCents, 52580)
    const debit = tapLaunchTotals(478, 47.8, 'debit', plan)
    assert.equal(debit.feeCents, 0)
    assert.equal(debit.amountCents, 52580)
    const skipped = tapLaunchTotals(478, 0, 'unknown', plan)
    assert.equal(skipped.amountCents, 47800)
    const off = tapLaunchTotals(478, 0, 'credit', surchargePlanFromEnv({}))
    assert.equal(off.feeCents, 0)
    assert.equal(off.amountCents, 47800)
    const small = creditSurchargeAmount(10, 'online', surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01' }))
    assert.equal(small, 0.3)
    const held = creditSurchargeAmount(10, 'online', surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true' }))
    assert.equal(held, 0)
    const callback = tapCallbackUrl('https://eas-field-app.onrender.com', 'job_helen', 'abc123')
    assert.equal(callback, 'https://eas-field-app.onrender.com/tap/return?job=job_helen&nonce=abc123')
    const description = tapLaunchDescription('Air duct cleaning, Dryer vent cleaning', 'job_helen')
    assert.equal(description, 'Express Air Solutions - Air duct cleaning, Dryer vent cleaning - EAS-helen')
    const link = buildPaymentForStripeLink({
      amountCents: credit.amountCents,
      description,
      metadata: {
        job_id: 'job_helen',
        eas_ref: 'EAS-helen',
        tech: 'Devin Brooks',
        fee_cents: String(credit.feeCents),
        tip_cents: String(credit.tipCents),
        card_choice: 'credit',
      },
      callback,
    })
    assert.match(link, /^payment:\/\/new\?/)
    assert.match(link, /amount=52580/)
    assert.match(link, /currency=usd/)
    assert.match(link, /autoprocess=true/)
    assert.match(link, /auto_return=true/)
    assert.match(link, /description=Express%20Air%20Solutions%20-%20Air%20duct%20cleaning%2C%20Dryer%20vent%20cleaning%20-%20EAS-helen/)
    assert.match(link, /metadata=%7B%22job_id%22%3A%22job_helen%22/)
    assert.match(link, /callback=https%3A%2F%2Feas-field-app.onrender.com%2Ftap%2Freturn%3Fjob%3Djob_helen%26nonce%3Dabc123/)
    assert.equal(link.includes(' '), false)
    assert.equal(tapIdsFromCallback({ stripeChargeId: 'ch_android', chargeId: 'pi_android', paymentIntentId: 'pi_android' })?.chargeId, 'ch_android')
    assert.equal(tapIdsFromCallback({ chargeId: 'ch_iphone' })?.chargeId, 'ch_iphone')
    assert.equal(tapIdsFromCallback({ chargeId: 'pi_android' })?.paymentIntentId, 'pi_android')
  })
})

describe('tap to pay return', { concurrency: false }, () => {
  test('start builds the credit link, and a verified return marks the job paid once', async () => {
    const previousSecret = process.env.STRIPE_SECRET_KEY
    const previousBase = process.env.APP_BASE_URL
    const original = globalThis.fetch
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.APP_BASE_URL = 'https://eas-field-app.onrender.com'
    const previousSurcharge = process.env.SURCHARGE_ENABLED
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-launch-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    let stripeAmount = 47800
    let funding = 'credit'
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.startsWith('https://api.stripe.com/')) {
        const charge = {
          id: 'ch_tap_helen',
          livemode: false,
          status: 'succeeded',
          paid: true,
          amount: stripeAmount,
          currency: 'usd',
          payment_intent: 'pi_tap_helen',
          metadata: { job_id: 'job_helen', eas_ref: 'EAS-helen', fee_cents: '0', tip_cents: '0', card_choice: 'credit' },
          payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding } },
        }
        if (url.includes('/v1/charges/ch_tap_helen')) return new Response(JSON.stringify(charge), { status: 200 })
        if (url.includes('/v1/payment_intents/pi_tap_helen')) {
          return new Response(JSON.stringify({
            id: 'pi_tap_helen',
            livemode: false,
            status: 'succeeded',
            amount: stripeAmount,
            amount_received: stripeAmount,
            currency: 'usd',
            metadata: charge.metadata,
            latest_charge: charge,
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ error: 'missing' }), { status: 404 })
      }
      return original(input, init)
    }
    try {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const started = await j(`${base}/api/jobs/job_helen/tap/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0, cardChoice: 'credit' }),
      })
      assert.equal(started.status, 200)
      assert.equal(started.body.amountCents, 47800)
      assert.equal(started.body.feeCents, 0)
      const link = String(started.body.url)
      assert.match(link, /amount=47800/)
      assert.match(link, /autoprocess=true/)
      assert.match(link, /auto_return=true/)
      assert.match(link, /callback=https%3A%2F%2Feas-field-app.onrender.com%2Ftap%2Freturn/)
      const nonce = String(started.body.nonce)
      const unpaid = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(unpaid.body, 'job_helen'), 478)

      stripeAmount = 100
      const mismatch = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ job: 'job_helen', nonce, status: 'success', charge_id: 'ch_tap_helen', amount: '47800', currency: 'usd' }),
      })
      assert.equal(mismatch.status, 400)
      const stillOpen = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(stillOpen.body, 'job_helen'), 478)

      stripeAmount = 47800
      const paid = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ job: 'job_helen', nonce, status: 'success', charge_id: 'ch_tap_helen' }),
      })
      assert.equal(paid.status, 200)
      assert.equal(paid.body.paid, true)
      assert.equal(paid.body.already, false)
      const after = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
      const payment = (after.body.payments as { reference: string; surcharge: number; amount: number }[]).find((row) => row.reference === 'pi_tap_helen')
      assert.equal(payment?.amount, 478)
      assert.equal(payment?.surcharge, 0)
      assert.equal((after.body.invoices as { jobId: string }[]).some((row) => row.jobId === 'job_helen'), true)

      const again = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ job: 'job_helen', nonce, status: 'success', charge_id: 'ch_tap_helen' }),
      })
      assert.equal(again.status, 200)
      assert.equal(again.body.already, true)
      const once = await j(`${base}/api/bootstrap`)
      assert.equal((once.body.payments as { reference: string }[]).filter((row) => row.reference === 'pi_tap_helen').length, 1)

      const secret = 'whsec_test_not_a_real_secret'
      const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET
      process.env.STRIPE_WEBHOOK_SECRET = secret
      const event = {
        type: 'payment_intent.succeeded',
        livemode: false,
        data: {
          object: {
            id: 'pi_tap_helen',
            livemode: false,
            amount: 47800,
            amount_received: 47800,
            created: Math.floor(Date.now() / 1000),
            description: 'Express Air Solutions - Air duct cleaning - EAS-helen',
            metadata: { job_id: 'job_helen', eas_ref: 'EAS-helen', fee_cents: '0', tip_cents: '0' },
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding: 'credit' } },
          },
        },
      }
      const payload = JSON.stringify(event)
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
      const webhook = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      const webhookBody = await webhook.json() as { ignored?: boolean; reason?: string }
      assert.equal(webhook.status, 200)
      assert.equal(webhookBody.ignored, true)
      assert.equal(webhookBody.reason, 'duplicate')
      if (previousWebhook == null) delete process.env.STRIPE_WEBHOOK_SECRET
      else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook
    } finally {
      globalThis.fetch = original
      if (previousSecret == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previousSecret
      if (previousBase == null) delete process.env.APP_BASE_URL
      else process.env.APP_BASE_URL = previousBase
      if (previousSurcharge == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previousSurcharge
      await close()
    }
  })

  test('cancel and error return without marking the job paid', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-cancel-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const started = await j(`${base}/api/jobs/job_helen/tap/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0, cardChoice: 'debit' }),
      })
      assert.equal(started.status, 200)
      assert.equal(started.body.amountCents, 47800)
      assert.equal(started.body.feeCents, 0)
      const cancelled = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ job: 'job_helen', nonce: started.body.nonce, status: 'cancelled' }),
      })
      assert.equal(cancelled.status, 200)
      assert.equal(cancelled.body.paid, false)
      assert.equal(cancelled.body.status, 'cancelled')
      assert.match(String(cancelled.body.message), /cancelled/)
      const second = await j(`${base}/api/jobs/job_helen/tap/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0, cardChoice: 'unknown' }),
      })
      const failed = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ job: 'job_helen', nonce: second.body.nonce, status: 'error', error: 'card_declined' }),
      })
      assert.equal(failed.status, 200)
      assert.equal(failed.body.paid, false)
      assert.equal(failed.body.status, 'error')
      assert.match(String(failed.body.message), /card_declined/)
      const after = await j(`${base}/api/bootstrap`)
      assert.equal(balanceOf(after.body, 'job_helen'), 478)
      assert.equal((after.body.invoices as unknown[]).length, 0)
    } finally {
      await close()
    }
  })

  test('Tap to Pay charges the plain job price and does not add a card surcharge', async () => {
    const previousSecret = process.env.STRIPE_SECRET_KEY
    const previousSurcharge = process.env.SURCHARGE_ENABLED
    const original = globalThis.fetch
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const refunds: string[] = []
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-fee-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.startsWith('https://api.stripe.com/')) {
        if (url.includes('/v1/refunds')) {
          refunds.push(String(init?.body ?? ''))
          return new Response(JSON.stringify({ id: 're_tap_debit_fee', status: 'succeeded', amount: 1306 }), { status: 200 })
        }
        return new Response(JSON.stringify({
          id: url.includes('/charges/') ? 'ch_tap_debit_fee' : 'pi_tap_debit_fee',
          livemode: false,
          status: 'succeeded',
          paid: true,
          amount: 47800,
          amount_received: 47800,
          currency: 'usd',
          payment_intent: 'pi_tap_debit_fee',
          metadata: { job_id: 'job_helen', eas_ref: 'EAS-helen', fee_cents: '0', tip_cents: '0', card_choice: 'unknown' },
          payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '0005', funding: 'debit' } },
          latest_charge: {
            id: 'ch_tap_debit_fee',
            livemode: false,
            status: 'succeeded',
            paid: true,
            amount: 47800,
            currency: 'usd',
            metadata: { job_id: 'job_helen' },
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '0005', funding: 'debit' } },
          },
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const started = await j(`${base}/api/jobs/job_helen/tap/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0, cardChoice: 'credit' }),
      })
      assert.equal(started.body.amountCents, 47800)
      assert.equal(started.body.feeCents, 0)
      const paid = await j(`${base}/api/tap/return`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          job: 'job_helen',
          nonce: started.body.nonce,
          status: 'success',
          charge_id: 'pi_tap_debit_fee',
          stripe_charge_id: 'ch_tap_debit_fee',
          payment_intent_id: 'pi_tap_debit_fee',
        }),
      })
      assert.equal(paid.status, 200)
      assert.equal(paid.body.paid, true)
      const after = await j(`${base}/api/bootstrap`)
      const payment = (after.body.payments as { reference: string; surcharge: number; surchargeRefunded?: number }[]).find((row) => row.reference === 'pi_tap_debit_fee')
      assert.equal(payment?.surcharge, 0)
      assert.equal(refunds.length, 0)
      const invoice = (after.body.invoices as { jobId: string; surcharge: number }[]).find((row) => row.jobId === 'job_helen')
      assert.equal(invoice?.surcharge, 0)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
    } finally {
      globalThis.fetch = original
      if (previousSecret == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previousSecret
      if (previousSurcharge == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previousSurcharge
      await close()
    }
  })

  test('the webhook matches metadata job_id before the amount, and Tap to Pay defaults to Stripe Terminal', async () => {
    const previous = process.env.STRIPE_WEBHOOK_SECRET
    const secret = 'whsec_test_not_a_real_secret'
    process.env.STRIPE_WEBHOOK_SECRET = secret
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-meta-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await j(`${base}/api/jobs/job_helen/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }) })
      const boot = await j(`${base}/api/bootstrap`)
      assert.equal((boot.body.tapApp as string) ?? (boot.body.settings as { tapToPayProvider: string }).tapToPayProvider, 'stripe_terminal')
      const saved = await j(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tapToPayProvider: 'stripe_dashboard' }),
      })
      assert.equal(saved.status, 200)
      assert.equal((saved.body as { tapToPayProvider: string }).tapToPayProvider, 'stripe_dashboard')
      const event = {
        type: 'payment_intent.succeeded',
        livemode: false,
        data: {
          object: {
            id: 'pi_tap_meta_helen',
            livemode: false,
            amount: 52580,
            amount_received: 52580,
            created: Math.floor(Date.now() / 1000),
            description: 'No reference in this description',
            metadata: { job_id: 'job_helen', eas_ref: 'EAS-helen', fee_cents: '0', tip_cents: '4780', card_choice: 'debit' },
            payment_method_details: { type: 'card_present', card_present: { brand: 'visa', last4: '4242', funding: 'debit' } },
          },
        },
      }
      const payload = JSON.stringify(event)
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
      const res = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      const body = await res.json() as { matched?: boolean; jobId?: string }
      assert.equal(res.status, 200)
      assert.equal(body.matched, true)
      assert.equal(body.jobId, 'job_helen')
      const after = await j(`${base}/api/bootstrap`)
      const payment = (after.body.payments as { reference: string; tip: number; surcharge: number }[]).find((row) => row.reference === 'pi_tap_meta_helen')
      assert.equal(payment?.tip, 47.8)
      assert.equal(payment?.surcharge, 0)
      assert.equal(balanceOf(after.body, 'job_helen'), 0)
    } finally {
      if (previous == null) delete process.env.STRIPE_WEBHOOK_SECRET
      else process.env.STRIPE_WEBHOOK_SECRET = previous
      await close()
    }
  })
})
