import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { ZELLE } from '../shared/brand.ts'
import { checkoutPaymentMethodTypes, ELEMENTS_EXCLUDED_PAYMENT_METHOD_TYPES, EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES, EXPRESS_CHECKOUT_WALLETS, PAYMENT_ELEMENT_OPTIONS, STRIPE_PAYMENT_METHOD_ORDER, payPageFooter } from '../shared/payMethods.ts'
import { createApp } from './app.ts'
import { createStripeTestCheckout, publishableKeyKind, readStripeTestCheckout, stripeKeyKind, stripePlan } from './stripeCheckout.ts'

const testKey = ['sk', 'test', 'not-a-real-secret'].join('_')
const liveKey = ['sk', 'live', 'not-a-real-secret'].join('_')
const testPublishable = ['pk', 'test', 'not-a-real-key'].join('_')
const livePublishable = ['pk', 'live', 'not-a-real-key'].join('_')
const signBody = JSON.stringify({
  signatureName: 'Ivy Chen',
  signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
})
const ivyLines = [
  { name: 'Express Air Solutions', amountCents: 17900 },
]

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

describe('stripe test checkout', { concurrency: false }, () => {
  test('a live key is refused and a missing key stays local', async () => {
    assert.equal(stripeKeyKind(''), 'missing')
    assert.equal(stripeKeyKind(liveKey), 'live')
    assert.deepEqual([...STRIPE_PAYMENT_METHOD_ORDER], ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay'])
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('wechat_pay'), true)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('us_bank_account'), true)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('card'), false)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('affirm'), false)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('klarna'), false)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('amazon_pay'), false)
    assert.equal(EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.every((type) => (ELEMENTS_EXCLUDED_PAYMENT_METHOD_TYPES as readonly string[]).includes(type)), true)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('link'), false)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('apple_pay'), false)
    assert.equal((EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES as readonly string[]).includes('google_pay'), false)
    assert.match(payPageFooter({ mode: 'stripe_live', publishableKey: 'pk_live_example' }), /Card, Apple Pay/)
    assert.equal(payPageFooter({ mode: 'stripe_live', publishableKey: 'pk_live_example' }).includes('test mode'), false)
    assert.equal(payPageFooter({ mode: 'stripe_live', publishableKey: 'pk_live_example' }).includes('live card is not charged'), false)
    assert.match(payPageFooter({ mode: 'stripe_test', publishableKey: 'pk_test_example' }), /Stripe test mode/)
    assert.equal(PAYMENT_ELEMENT_OPTIONS.wallets.link, 'never')
    assert.equal(PAYMENT_ELEMENT_OPTIONS.wallets.applePay, 'auto')
    assert.equal(PAYMENT_ELEMENT_OPTIONS.wallets.googlePay, 'auto')
    assert.equal(PAYMENT_ELEMENT_OPTIONS.terms.card, 'never')
    assert.equal(EXPRESS_CHECKOUT_WALLETS.link, 'never')
    assert.equal(EXPRESS_CHECKOUT_WALLETS.applePay, 'always')
    assert.equal(EXPRESS_CHECKOUT_WALLETS.googlePay, 'always')
    assert.deepEqual([...STRIPE_PAYMENT_METHOD_ORDER], ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay'])
    assert.equal(PAYMENT_ELEMENT_OPTIONS.paymentMethodOrder.includes('link' as never), false)
    assert.equal(stripeKeyKind(testKey), 'test')
    assert.equal(stripeKeyKind('rkcs_test_not_a_real_secret'), 'test')
    assert.equal(publishableKeyKind(livePublishable), 'live')
    assert.equal(stripePlan({ STRIPE_SECRET_KEY: testKey }).mode, 'local')
    assert.equal(stripePlan({ STRIPE_SECRET_KEY: testKey, STRIPE_PUBLISHABLE_KEY: testPublishable }).mode, 'stripe_test')
    assert.equal(stripePlan({ STRIPE_SECRET_KEY: liveKey, STRIPE_PUBLISHABLE_KEY: testPublishable }).mode, 'local')
    let called = false
    const live = await createStripeTestCheckout({
      secret: liveKey,
      token: 'demo-ivy',
      jobId: 'job_ivy',
      lines: ivyLines,
      successUrl: 'http://127.0.0.1/pay/demo-ivy?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'http://127.0.0.1/pay/demo-ivy?checkout=cancel',
    }, async () => {
      called = true
      return new Response('{}', { status: 200 })
    })
    assert.equal(live.ok, false)
    assert.equal(called, false)
    const missing = await createStripeTestCheckout({
      secret: '',
      token: 'demo-ivy',
      jobId: 'job_ivy',
      lines: ivyLines,
      successUrl: 'http://127.0.0.1/pay/demo-ivy',
      cancelUrl: 'http://127.0.0.1/pay/demo-ivy',
    }, async () => {
      called = true
      return new Response('{}', { status: 200 })
    })
    assert.equal(missing.ok, false)
    assert.equal(called, false)
  })

  test('checkout payment methods drop Klarna and Affirm outside their US limits and never include Link', () => {
    assert.deepEqual(checkoutPaymentMethodTypes(3499), ['card', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(3500), ['card', 'klarna', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(4999), ['card', 'klarna', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(5000), ['card', 'klarna', 'affirm', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(400000), ['card', 'klarna', 'affirm', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(992800), ['card', 'affirm', 'amazon_pay'])
    assert.deepEqual(checkoutPaymentMethodTypes(3000001), ['card', 'amazon_pay'])
  })

  test('a test key asks Stripe for checkout and keeps the card number off the request', async () => {
    let url = ''
    let auth = ''
    let raw = ''
    const started = await createStripeTestCheckout({
      secret: testKey,
      token: 'demo-ivy',
      jobId: 'job_ivy',
      jobCode: 'EAS-1001',
      lines: ivyLines,
      successUrl: 'http://127.0.0.1:9/pay/demo-ivy?checkout=success&session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'http://127.0.0.1:9/pay/demo-ivy?checkout=cancel',
    }, async (input, init) => {
      url = String(input)
      auth = String(init?.headers && (init.headers as Record<string, string>).Authorization)
      if (url === 'https://api.stripe.com/v1/customers') {
        return new Response(JSON.stringify({ id: 'cus_test_once', livemode: false }), { status: 200 })
      }
      raw = String(init?.body ?? '')
      return new Response(JSON.stringify({
        id: 'cs_test_demo',
        url: 'https://checkout.stripe.com/c/pay/cs_test_demo',
        livemode: false,
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    assert.equal(started.ok, true)
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions')
    assert.equal(auth, `Bearer ${testKey}`)
    assert.equal(raw.includes(liveKey), false)
    assert.equal(raw.includes('4242'), false)
    const fields = new URLSearchParams(raw)
    assert.equal(fields.get('line_items[0][price_data][unit_amount]'), '17900')
    assert.equal(fields.get('line_items[1][price_data][product_data][name]'), null)
    assert.equal([...fields.keys()].some((key) => key.startsWith('payment_method_types')), false)
    const excluded = [...fields.entries()]
      .filter(([key]) => key.startsWith('excluded_payment_method_types['))
      .map(([, value]) => value)
    assert.deepEqual(excluded, [...EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES])
    assert.equal([...fields.values()].includes('link'), false)
    assert.equal(fields.get('saved_payment_method_options[payment_method_save]'), 'disabled')
    assert.equal(fields.get('wallet_options[link][display]'), 'never')
    assert.equal(fields.get('customer'), 'cus_test_once')
    assert.equal([...fields.keys()].some((key) => key.includes('setup_future_usage')), false)
    assert.equal(fields.get('metadata[payToken]'), 'demo-ivy')
    assert.equal(fields.get('metadata[job_id]'), 'job_ivy')
    assert.equal(fields.get('metadata[eas_ref]'), 'EAS-1001')
    assert.equal(fields.get('payment_intent_data[description]'), 'EAS-1001')
    assert.equal(fields.get('payment_intent_data[metadata][eas_ref]'), 'EAS-1001')
    assert.match(fields.get('success_url') ?? '', /\{CHECKOUT_SESSION_ID\}/)
    const badHost = await createStripeTestCheckout({
      secret: testKey,
      token: 'demo-ivy',
      jobId: 'job_ivy',
      lines: ivyLines,
      successUrl: 'http://127.0.0.1/pay/demo-ivy',
      cancelUrl: 'http://127.0.0.1/pay/demo-ivy',
    }, async () => new Response(JSON.stringify({
      id: 'cs_test_demo',
      url: 'https://evil.example/pay',
      livemode: false,
    }), { status: 200 }))
    assert.equal(badHost.ok, false)
  })

  test('checkout falls back to card if Stripe rejects dynamic payment method config and logs the error without secrets', async () => {
    const calls: URLSearchParams[] = []
    const logged: string[] = []
    const origError = console.error
    console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')) }
    try {
      const started = await createStripeTestCheckout({
        secret: testKey,
        token: 'demo-ivy',
        jobId: 'job_demo_customer',
        jobCode: 'EAS-1102',
        lines: [{ name: 'Nibble dibble', amountCents: 992800, description: 'Test line' }],
        successUrl: 'http://127.0.0.1:9/pay/demo-ivy?checkout=success&session_id={CHECKOUT_SESSION_ID}',
        cancelUrl: 'http://127.0.0.1:9/pay/demo-ivy?checkout=cancel',
      }, async (input, init) => {
        const url = String(input)
        if (url === 'https://api.stripe.com/v1/customers') {
          return new Response(JSON.stringify({ id: 'cus_test_fb', livemode: false }), { status: 200 })
        }
        const params = new URLSearchParams(String(init?.body ?? ''))
        calls.push(params)
        if (calls.length === 1) {
          return new Response(JSON.stringify({
            error: {
              type: 'invalid_request_error',
              param: 'excluded_payment_method_types',
              message: 'The payment method type provided: affirm is invalid.',
            },
          }), { status: 400 })
        }
        return new Response(JSON.stringify({
          id: 'cs_test_fallback',
          url: 'https://checkout.stripe.com/c/pay/cs_test_fallback',
          livemode: false,
        }), { status: 200 })
      })
      assert.equal(started.ok, true)
      assert.equal(calls.length, 2)
      assert.equal([...calls[0].keys()].some((k) => k.startsWith('excluded_payment_method_types')), true)
      assert.equal(calls[1].get('payment_method_types[0]'), 'card')
      assert.equal([...calls[1].keys()].some((k) => k.startsWith('excluded_payment_method_types')), false)
      assert.equal(logged.length, 1)
      assert.match(logged[0], /stripe_checkout_error/)
      assert.match(logged[0], /EAS-1102/)
      assert.match(logged[0], /affirm is invalid/)
      assert.equal(logged[0].includes(testKey), false)
    } finally {
      console.error = origError
    }
  })

  test('a paid test session can be read and a live session cannot', async () => {
    const live = await readStripeTestCheckout({
      secret: testKey,
      sessionId: 'cs_test_demo',
      token: 'demo-ivy',
    }, async () => new Response(JSON.stringify({ livemode: true, payment_status: 'paid', amount_total: 17900, metadata: { payToken: 'demo-ivy' } }), { status: 200 }))
    assert.equal(live.ok, false)
    if (!live.ok) assert.equal(live.reason, 'live_session')
    const read = await readStripeTestCheckout({
      secret: testKey,
      sessionId: 'cs_test_demo',
      token: 'demo-ivy',
    }, async (input) => {
      assert.match(String(input), /cs_test_demo/)
      return new Response(JSON.stringify({
        livemode: false,
        payment_status: 'paid',
        amount_total: 17900,
        metadata: { payToken: 'demo-ivy' },
        payment_intent: { id: 'pi_test_ivy', status: 'succeeded', payment_method: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'debit', wallet: { type: 'apple_pay' } } } },
      }), { status: 200 })
    })
    assert.equal(read.ok, true)
    if (read.ok) {
      assert.equal(read.method, 'apple_pay')
      assert.equal(read.funding, 'debit')
      assert.equal(read.last4, '4242')
      assert.equal(read.amountCents, 17900)
    }
    const rejected = await readStripeTestCheckout({
      secret: liveKey,
      sessionId: 'cs_live_nope',
      token: 'demo-ivy',
    }, async () => {
      throw new Error('network')
    })
    assert.equal(rejected.ok, false)
  })

  test('the customer link offers test wallets and Zelle, and Stripe stays off without a test key', async () => {
    const previous = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    delete process.env.STRIPE_SECRET_KEY
    delete process.env.STRIPE_PUBLISHABLE_KEY
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-pay-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const original = globalThis.fetch
    let stripeCalled = false
    globalThis.fetch = async (input, init) => {
      if (String(input).includes('api.stripe.com') || String(input).includes('leadconnectorhq.com')) stripeCalled = true
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      const view = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(view.status, 200)
      assert.equal(view.body.testMode, true)
      assert.equal((view.body.stripe as { mode: string; liveCharges: boolean }).mode, 'local')
      assert.equal((view.body.stripe as { liveCharges: boolean }).liveCharges, false)
      assert.equal((view.body.zelle as { tag: string; name: string }).tag, ZELLE.tag)
      assert.equal((view.body.zelle as { name: string }).name, ZELLE.name)
      const unsigned = await j(`${base}/api/pay/demo-ivy/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0 }),
      })
      assert.equal(unsigned.status, 400)
      const signed = await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: signBody,
      })
      assert.equal(signed.status, 200)
      const checkout = await j(`${base}/api/pay/demo-ivy/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0 }),
      })
      assert.equal(checkout.status, 503)
      await j(`${base}/api/jobs/job_jordan/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: signBody })
      const link = await j(`${base}/api/jobs/job_jordan/links`, { method: 'POST', body: '{}' })
      assert.equal(link.status, 200)
      const token = String(link.body.token)
      const zelle = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'zelle', tip: 0, number: '4242424242424242' }),
      })
      assert.equal(zelle.status, 400)
      const jordanSign = await j(`${base}/api/pay/${token}/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signatureName: 'Jordan Ellis',
          signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        }),
      })
      assert.equal(jordanSign.status, 200)
      const marked = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'zelle', tip: 0 }),
      })
      assert.equal(marked.status, 200)
      assert.equal((marked.body.view as { held: boolean; state: string }).held, true)
      assert.equal((marked.body.view as { state: string }).state, 'pending')
      const boot = await j(`${base}/api/bootstrap`)
      const queue = boot.body.crmOutbox as { reason: string; summary: string }[]
      const row = queue.find((entry) => entry.summary.includes('pay link'))
      assert.ok(row)
      assert.equal(row?.reason, 'not_configured')
      assert.equal(stripeCalled, false)
      process.env.STRIPE_SECRET_KEY = liveKey
      process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
      const refused = await j(`${base}/api/pay/demo-ivy/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0 }),
      })
      assert.equal(refused.status, 400)
      assert.equal(stripeCalled, false)
    } finally {
      globalThis.fetch = original
      if (previous == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previous
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      await close()
    }
  })

  test('a test key records Stripe checkout without a live charge', async () => {
    const previous = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-stripe-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url === 'https://api.stripe.com/v1/customers' && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'cus_test_ivy', livemode: false }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/checkout/sessions' && init?.method === 'POST') {
        return new Response(JSON.stringify({
          id: 'cs_test_ivy',
          url: 'https://checkout.stripe.com/c/pay/cs_test_ivy',
          livemode: false,
        }), { status: 200 })
      }
      if (url.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_ivy')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_status: 'paid',
          amount_total: 17900,
          metadata: { payToken: 'demo-ivy' },
          payment_intent: { id: 'pi_test_ivy', status: 'succeeded', payment_method: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'debit', wallet: null } } },
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      const signed = await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: signBody,
      })
      assert.equal(signed.status, 200)
      const started = await j(`${base}/api/pay/demo-ivy/checkout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tip: 0 }),
      })
      assert.equal(started.status, 200)
      assert.equal(started.body.url, 'https://checkout.stripe.com/c/pay/cs_test_ivy')
      const done = await j(`${base}/api/pay/demo-ivy/checkout/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: 'cs_test_ivy' }),
      })
      assert.equal(done.status, 200)
      assert.equal((done.body.view as { state: string }).state, 'paid')
      const boot = await j(`${base}/api/bootstrap`)
      const payments = boot.body.payments as { reference: string; last4: string; method: string; amount: number; surcharge: number }[]
      const payment = payments.find((entry) => entry.reference === 'pi_test_ivy')
      assert.equal(payment?.last4, '4242')
      assert.equal(payment?.method, 'card')
      assert.equal(payment?.amount, 179)
      assert.equal(payment?.surcharge, 0)
      assert.equal(JSON.stringify(boot.body).includes(testKey), false)
      const queue = boot.body.crmOutbox as { reason: string }[]
      assert.ok(queue.some((entry) => entry.reason === 'not_configured'))
    } finally {
      globalThis.fetch = original
      if (previous == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previous
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      await close()
    }
  })

  test('the fee is quoted only after card funding is credit', async () => {
    const previous = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    const previousSurcharge = process.env.SURCHARGE_ENABLED
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-quote-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const original = globalThis.fetch
    const intents: string[] = []
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/confirmation_tokens/ctoken_credit')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'credit' } },
        }), { status: 200 })
      }
      if (url.includes('/v1/confirmation_tokens/ctoken_unknown')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '1111' } },
        }), { status: 200 })
      }
      if (url.includes('/v1/confirmation_tokens/ctoken_debit')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '5556', funding: 'debit' } },
        }), { status: 200 })
      }
      if (url.includes('/v1/confirmation_tokens/ctoken_ach')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'us_bank_account', us_bank_account: { last4: '6789' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents' && init?.method === 'POST') {
        const raw = String(init.body ?? '')
        intents.push(raw)
        const fields = new URLSearchParams(raw)
        return new Response(JSON.stringify({
          id: fields.get('metadata[surchargeCents]') === '537' ? 'pi_credit' : 'pi_plain',
          client_secret: 'pi_test_secret_demo',
          livemode: false,
          amount: Number(fields.get('amount')),
          status: 'requires_confirmation',
          amount_details: { surcharge: { maximum_amount: 537, status: 'available' } },
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      const signed = await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: signBody,
      })
      assert.equal(signed.status, 200)
      const credit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_credit', tip: 0 }),
      })
      assert.equal(credit.status, 200)
      assert.equal(credit.body.funding, 'credit')
      assert.equal(credit.body.surcharge, 5.37)
      assert.equal(credit.body.total, 184.37)
      const debit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_debit', tip: 0 }),
      })
      assert.equal(debit.status, 200)
      assert.equal(debit.body.surcharge, 0)
      assert.equal(debit.body.total, 179)
      const unknown = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_unknown', tip: 0 }),
      })
      assert.equal(unknown.status, 200)
      assert.equal(unknown.body.funding, 'unknown')
      assert.equal(unknown.body.surcharge, 0)
      assert.equal(unknown.body.total, 179)
      const ach = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_ach', tip: 0 }),
      })
      assert.equal(ach.status, 400)
      assert.match(String(ach.body.error), /not offered/)
      assert.equal(intents.some((raw) => [...new URLSearchParams(raw).keys()].some((key) => key.startsWith('payment_method_types'))), false)
      assert.equal(intents.some((raw) => new URLSearchParams(raw).get('automatic_payment_methods[enabled]') === 'true'), true)
      assert.equal(intents.every((raw) => [...new URLSearchParams(raw).entries()].some(([key, value]) => key.startsWith('excluded_payment_method_types') && value === 'wechat_pay')), true)
      assert.equal(intents.every((raw) => [...new URLSearchParams(raw).entries()].some(([key, value]) => key.startsWith('excluded_payment_method_types') && value === 'card')), false)
      assert.equal(intents.every((raw) => [...new URLSearchParams(raw).entries()].some(([key, value]) => key.startsWith('excluded_payment_method_types') && value === 'link')), false)
      assert.equal(intents.every((raw) => [...new URLSearchParams(raw).keys()].some((key) => key.includes('setup_future_usage') || key === 'customer' || key.startsWith('customer[') || key === 'save_payment_method')), false)
      assert.equal(JSON.stringify(credit.body).includes(testKey), false)
    } finally {
      globalThis.fetch = original
      if (previous == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previous
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      if (previousSurcharge == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previousSurcharge
      delete process.env.SURCHARGE_START_DATE
      await close()
    }
  })

  test('a Stripe maximum below our fee lowers the quote and the 4242 payment still succeeds', async () => {
    const previous = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    const previousSurcharge = process.env.SURCHARGE_ENABLED
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-stripe-cap-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const original = globalThis.fetch
    let intentAmount = 0
    let intentSurcharge = 0
    const updates: string[] = []
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/confirmation_tokens/ctoken_4242')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'credit' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        intentAmount = Number(fields.get('amount'))
        intentSurcharge = Number(fields.get('metadata[surchargeCents]') ?? 0)
        return new Response(JSON.stringify({
          id: 'pi_hope_4242',
          client_secret: 'pi_hope_4242_secret_demo',
          livemode: false,
          amount: intentAmount,
          status: 'requires_confirmation',
          amount_details: { surcharge: { maximum_amount: 1200, status: 'available' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents/pi_hope_4242' && init?.method === 'POST' && !url.endsWith('/confirm')) {
        const fields = new URLSearchParams(String(init.body ?? ''))
        updates.push(String(init.body ?? ''))
        intentAmount = Number(fields.get('amount'))
        intentSurcharge = Number(fields.get('metadata[surchargeCents]') ?? 0)
        return new Response(JSON.stringify({
          id: 'pi_hope_4242',
          client_secret: 'pi_hope_4242_secret_demo',
          livemode: false,
          amount: intentAmount,
          status: 'requires_confirmation',
          metadata: { payToken: 'demo-hope', surchargeCents: String(intentSurcharge), tipCents: '0' },
        }), { status: 200 })
      }
      if (url.startsWith('https://api.stripe.com/v1/payment_intents/pi_hope_4242') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({
          id: 'pi_hope_4242',
          client_secret: 'pi_hope_4242_secret_demo',
          livemode: false,
          amount: intentAmount,
          status: 'requires_confirmation',
          metadata: { payToken: 'demo-hope', surchargeCents: String(intentSurcharge), tipCents: '0' },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents/pi_hope_4242/confirm' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        assert.equal(fields.get('amount'), String(intentAmount))
        assert.equal(fields.get('amount_details[surcharge][amount]'), '1200')
        return new Response(JSON.stringify({
          id: 'pi_hope_4242',
          client_secret: 'pi_hope_4242_secret_demo',
          livemode: false,
          amount: intentAmount,
          status: 'succeeded',
          metadata: { payToken: 'demo-hope', surchargeCents: String(intentSurcharge), tipCents: '0' },
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      const signed = await j(`${base}/api/pay/demo-hope/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signatureName: 'Nina Patel',
          signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        }),
      })
      assert.equal(signed.status, 200)
      const quote = await j(`${base}/api/pay/demo-hope/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_4242', tip: 0 }),
      })
      assert.equal(quote.status, 200)
      assert.equal(quote.body.surcharge, 12)
      assert.equal(quote.body.total, 669)
      assert.equal(String(quote.body.error ?? '').includes('higher than Stripe allows'), false)
      assert.equal(updates.some((body) => body.includes('amount=66900') && body.includes('metadata%5BsurchargeCents%5D=1200')), true)
      const confirmed = await j(`${base}/api/pay/demo-hope/intent/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paymentIntentId: 'pi_hope_4242', confirmationTokenId: 'ctoken_4242' }),
      })
      assert.equal(confirmed.status, 200)
      assert.equal(confirmed.body.paid, true)
      const invoice = await j(`${base}/api/pay/demo-hope/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 12)
      assert.equal(invoice.body.total, 669)
    } finally {
      globalThis.fetch = original
      if (previous == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previous
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      if (previousSurcharge == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previousSurcharge
      delete process.env.SURCHARGE_START_DATE
      await close()
    }
  })

  test('a Stripe maximum of zero charges no fee and still quotes the payment', async () => {
    const previous = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    const previousSurcharge = process.env.SURCHARGE_ENABLED
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-stripe-zero-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/confirmation_tokens/ctoken_4242')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'credit' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        return new Response(JSON.stringify({
          id: 'pi_hope_zero',
          client_secret: 'pi_hope_zero_secret_demo',
          livemode: false,
          amount: Number(fields.get('amount')),
          status: 'requires_confirmation',
          amount_details: { surcharge: { maximum_amount: 0, status: 'unavailable' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents/pi_hope_zero' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        return new Response(JSON.stringify({
          id: 'pi_hope_zero',
          client_secret: 'pi_hope_zero_secret_demo',
          livemode: false,
          amount: Number(fields.get('amount')),
          status: 'requires_confirmation',
        }), { status: 200 })
      }
      return original(input, init)
    }
    try {
      const base = `http://127.0.0.1:${port}`
      await j(`${base}/api/pay/demo-hope/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signatureName: 'Nina Patel',
          signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        }),
      })
      const quote = await j(`${base}/api/pay/demo-hope/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_4242', tip: 0 }),
      })
      assert.equal(quote.status, 200)
      assert.equal(quote.body.surcharge, 0)
      assert.equal(quote.body.total, 657)
    } finally {
      globalThis.fetch = original
      if (previous == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previous
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      if (previousSurcharge == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previousSurcharge
      delete process.env.SURCHARGE_START_DATE
      await close()
    }
  })

  test('the customer pay page sends the shopper to Stripe Checkout', () => {
    const source = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'flows.tsx'), 'utf8')
    const payPage = source.slice(source.indexOf('export function PayPage'))
    assert.match(payPage, /data-testid="pay-securely"/)
    assert.match(payPage, /tipPercent: tipPct/)
    assert.equal(payPage.includes('StripePay'), false)
    assert.equal(payPage.includes('Review total'), false)
    assert.equal(payPage.includes('payment-element'), false)
    assert.equal(PAYMENT_ELEMENT_OPTIONS.paymentMethodOrder.includes('card'), true)
    assert.equal(EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.includes('klarna' as never), false)
  })
})
