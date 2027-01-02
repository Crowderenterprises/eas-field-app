import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { payOverTimeCopy, tipFromPercent } from '../shared/payTip.ts'
import { createApp } from './app.ts'

const testKey = ['sk', 'test', 'not-a-real-secret'].join('_')
const testPublishable = ['pk', 'test', 'not-a-real-key'].join('_')
const signBody = JSON.stringify({
  signatureName: 'Ivy Chen',
  signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
})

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

describe('hosted checkout tips', { concurrency: false }, () => {
  test('tip percents use the services balance and hide pay-later copy below the minimums', () => {
    assert.equal(tipFromPercent(200, 15), 30)
    assert.equal(tipFromPercent(2, 20), 0.4)
    assert.equal(payOverTimeCopy(2), '')
    assert.equal(payOverTimeCopy(35), 'Pay over time with Klarna.')
    assert.equal(payOverTimeCopy(50), 'Pay over time with Affirm or Klarna.')
    assert.equal(payOverTimeCopy(9928), 'Pay over time with Affirm.')
    assert.equal(payOverTimeCopy(35000), '')
  })

  test('checkout ignores a client amount and charges the job balance plus the chosen tip', async () => {
    const previous = {
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    }
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_checkout'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-checkout-tip-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const original = globalThis.fetch
    let checkoutBody = ''
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://api.stripe.com/v1/customers' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'cus_test_tip', livemode: false }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/checkout/sessions' && init?.method === 'POST') {
        checkoutBody = String(init.body ?? '')
        return new Response(JSON.stringify({
          id: 'cs_test_tip',
          url: 'https://checkout.stripe.com/c/pay/cs_test_tip',
          livemode: false,
        }), { status: 200 })
      }
      if (url.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_tip')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_status: 'paid',
          amount_total: 20585,
          metadata: { payToken: 'demo-ivy', tipCents: '2685' },
          payment_intent: { id: 'pi_test_tip', status: 'succeeded', payment_method: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'debit', wallet: null } } },
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      const signed = await j(`${base}/api/pay/demo-ivy/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: signBody })
      assert.equal(signed.status, 200)
      const view = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(view.body.balance, 179)
      const started = await j(`${base}/api/pay/demo-ivy/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tipPercent: 15, tip: 999, amount: 1 }),
      })
      assert.equal(started.status, 200)
      assert.equal(started.body.url, 'https://checkout.stripe.com/c/pay/cs_test_tip')
      const fields = new URLSearchParams(checkoutBody)
      const amounts: number[] = []
      for (const [key, value] of fields.entries()) {
        if (key.endsWith('[price_data][unit_amount]')) amounts.push(Number(value))
      }
      assert.equal(amounts.reduce((sum, value) => sum + value, 0), 20585)
      assert.equal([...fields.entries()].some(([key, value]) => key.includes('product_data') && value === 'Tip'), true)
      assert.equal(fields.get('metadata[tipCents]'), '2685')
      assert.equal(fields.get('metadata[jobId]'), 'job_ivy')
      assert.match(fields.get('payment_intent_data[description]') ?? '', /^EAS-100[78]$/)
      assert.equal([...fields.keys()].some((key) => key.startsWith('payment_method_types')), false)
      const excluded = [...fields.entries()]
        .filter(([key]) => key.startsWith('excluded_payment_method_types['))
        .map(([, value]) => value)
      assert.equal(excluded.includes('us_bank_account'), true)
      assert.equal(excluded.includes('cashapp'), true)
      assert.equal(excluded.includes('crypto'), true)
      assert.equal(excluded.includes('wechat_pay'), true)
      assert.equal(excluded.includes('card'), false)
      assert.equal(excluded.includes('klarna'), false)
      assert.equal(excluded.includes('affirm'), false)
      assert.equal(excluded.includes('amazon_pay'), false)
      assert.equal([...fields.values()].includes('link'), false)
      assert.equal([...fields.keys()].some((key) => key.includes('setup_future_usage')), false)
      assert.equal(fields.get('customer'), 'cus_test_tip')
      assert.equal(fields.get('saved_payment_method_options[payment_method_save]'), 'disabled')
      assert.equal(fields.get('wallet_options[link][display]'), 'never')
      assert.match(fields.get('success_url') ?? '', /checkout=success/)
      assert.match(fields.get('cancel_url') ?? '', /checkout=cancel/)

      const payload = JSON.stringify({
        type: 'checkout.session.completed',
        livemode: false,
        data: {
          object: {
            id: 'cs_test_tip',
            livemode: false,
            payment_status: 'paid',
            amount_total: 20585,
            payment_intent: 'pi_test_tip',
            metadata: { payToken: 'demo-ivy', jobId: 'job_ivy', tipCents: '2685' },
          },
        },
      })
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', 'whsec_test_checkout').update(`${timestamp}.${payload}`).digest('hex')
      const hooked = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(hooked.status, 200)
      const paid = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(paid.body.state, 'paid')
      assert.equal(paid.body.tipAmount, 26.85)
      const again = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(again.status, 200)
      const boot = await j(`${base}/api/bootstrap`)
      const payments = (boot.body.payments as { jobId: string; tip: number; amount: number }[]).filter((row) => row.jobId === 'job_ivy')
      assert.equal(payments.length, 1)
      assert.equal(payments[0]?.amount, 179)
      assert.equal(payments[0]?.tip, 26.85)
    } finally {
      globalThis.fetch = original
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })
})
