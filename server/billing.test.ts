import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { creditSurchargeAmount, proportionalSurchargeRefund, surchargePlanFromEnv } from '../shared/billing.ts'
import { createApp } from './app.ts'
import { verifyStripeWebhook } from './stripeCheckout.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const blocked = ['enterprisescrowder', 'gmail.com'].join('@')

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

async function sign(base: string, token: string, name: string) {
  return j(`${base}/api/pay/${token}/sign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ signatureName: name, signatureDataUrl: signPng }),
  })
}

describe('card surcharge, signature, invoice, and zelle confirm', { concurrency: false }, () => {
  test('surcharge math uses processing cost, the 3% cap, and stays off by default', () => {
    const off = surchargePlanFromEnv({})
    assert.equal(off.enabled, false)
    assert.equal(creditSurchargeAmount(179, 'online', off), 0)
    const blocked = surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true' })
    assert.equal(blocked.enabled, false)
    const on = surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01' })
    assert.equal(on.enabled, true)
    assert.equal(creditSurchargeAmount(179, 'online', on), 5.37)
    assert.equal(creditSurchargeAmount(10, 'online', on), 0.3)
    assert.equal(creditSurchargeAmount(478, 'tap', on), 0)
    assert.equal(creditSurchargeAmount(478, 'online', on), 14.16)
    assert.equal(creditSurchargeAmount(301, 'online', on), 9.02)
    const withApp = surchargePlanFromEnv({ SURCHARGE_ENABLED: '1', SURCHARGE_START_DATE: '2026-01-01', TAP_APP_FEE_PERCENT: '1.2' })
    assert.equal(creditSurchargeAmount(478, 'tap', withApp), 0)
    assert.equal(on.wallets, true)
    assert.equal(surchargePlanFromEnv({ SURCHARGE_WALLETS: 'off' }).wallets, false)
    assert.equal(proportionalSurchargeRefund(5.37, 184.37, 92.185), 2.69)
  })

  test('pay page requires a signature, records the surcharge, and previews the invoice', async () => {
    const previous = process.env.SURCHARGE_ENABLED
    const previousStart = process.env.SURCHARGE_START_DATE
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-bill-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const unsigned = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 10, last4: '4242', funding: 'credit' }),
      })
      assert.equal(unsigned.status, 400)
      assert.match(String(unsigned.body.error), /sign the estimate first/)

      const view = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(view.body.signed, false)
      assert.equal(view.body.surchargePercent, 3)
      assert.equal(JSON.stringify(view.body).includes(blocked), false)

      const signed = await sign(base, 'demo-ivy', 'Ivy Chen')
      assert.equal(signed.status, 200)
      assert.equal(signed.body.signed, true)

      const paid = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 10, last4: '4242', funding: 'credit' }),
      })
      assert.equal(paid.status, 200)
      assert.equal((paid.body.view as { state: string; balance: number }).state, 'paid')
      assert.equal((paid.body.view as { balance: number }).balance, 0)

      const boot = await j(`${base}/api/bootstrap`)
      const payment = (boot.body.payments as { jobId: string; amount: number; tip: number; surcharge: number; surchargePercent: number; status: string }[])
        .find((entry) => entry.jobId === 'job_ivy' && entry.status === 'succeeded')
      assert.equal(payment?.amount, 179)
      assert.equal(payment?.tip, 10)
      assert.equal(payment?.surcharge, 5.37)
      assert.equal(payment?.surchargePercent, 3)

      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 5.37)
      assert.equal(invoice.body.tip, 10)
      assert.equal(invoice.body.total, 194.37)
      assert.equal(invoice.body.signatureName, 'Ivy Chen')
      assert.match(String(invoice.body.signatureDataUrl), /^data:image\//)
      const photos = invoice.body.photos as { jobId?: string; dataUrl: string; label: string }[]
      assert.equal(photos.length, 3)
      assert.equal(photos[0]?.label, 'After')
      assert.match(photos[0]?.dataUrl ?? '', /^data:image\/jpeg;base64,/)
      assert.match(String(invoice.body.preview), /Would be texted and emailed to the customer/)
      assert.equal(invoice.body.phone, '(470) 470-4078')
      assert.equal(invoice.body.email, 'support@expressairsolutions.com')
      assert.equal(JSON.stringify(invoice.body).includes(blocked), false)
      const queue = boot.body.crmOutbox as { reason: string }[]
      assert.ok(queue.every((entry) => entry.reason === 'not_configured'))
    } finally {
      if (previous == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previous
      if (previousStart == null) delete process.env.SURCHARGE_START_DATE
      else process.env.SURCHARGE_START_DATE = previousStart
      await close()
    }
  })

  test('a zero surcharge stays off the card total', async () => {
    const previous = process.env.SURCHARGE_ENABLED
    const previousStart = process.env.SURCHARGE_START_DATE
    delete process.env.SURCHARGE_ENABLED
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zero-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await sign(base, 'demo-ivy', 'Ivy Chen')
      const paid = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0, funding: 'credit' }),
      })
      assert.equal(paid.status, 200)
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.body.surcharge, 0)
      assert.equal(invoice.body.total, 179)
    } finally {
      if (previous == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previous
      if (previousStart == null) delete process.env.SURCHARGE_START_DATE
      else process.env.SURCHARGE_START_DATE = previousStart
      await close()
    }
  })

  test('zelle has no surcharge and no invoice until the office confirms', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await j(`${base}/api/jobs/job_jordan/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Jordan Ellis', signatureDataUrl: signPng }) })
      const link = await j(`${base}/api/jobs/job_jordan/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const token = String(link.body.token)
      await sign(base, token, 'Jordan Ellis')
      const marked = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'zelle', tip: 5 }),
      })
      assert.equal(marked.status, 200)
      assert.equal((marked.body.view as { state: string }).state, 'pending')
      const boot = await j(`${base}/api/bootstrap`)
      const pending = (boot.body.payments as { id: string; jobId: string; status: string; surcharge: number }[])
        .find((entry) => entry.jobId === 'job_jordan' && entry.status === 'pending')
      assert.equal(pending?.surcharge, 0)
      const early = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(early.status, 404)

      const tech = await j(`${base}/api/payments/${pending?.id}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' },
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(tech.status, 403)

      const confirmed = await j(`${base}/api/payments/${pending?.id}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(confirmed.status, 200)
      const invoice = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 0)
      assert.equal(invoice.body.methodLabel, 'Zelle')
      assert.equal(invoice.body.tip, 5)
    } finally {
      await close()
    }
  })

  test('mister brush invoice preview stays do-not-disturb', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-dnd-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await j(`${base}/api/jobs/job_camila/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Camila Ortiz', signatureDataUrl: signPng }) })
      const link = await j(`${base}/api/jobs/job_camila/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const token = String(link.body.token)
      await sign(base, token, 'Camila Ortiz')
      const paid = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'google_pay', outcome: 'succeeded', tip: 0, funding: 'debit' }),
      })
      assert.equal(paid.status, 200)
      const invoice = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(invoice.body.delivery, 'suppressed')
      assert.match(String(invoice.body.preview), /would not be texted or emailed/)
      assert.equal(String(invoice.body.preview).includes('Would be texted and emailed'), false)
    } finally {
      await close()
    }
  })

  test('a signed test webhook marks the invoice paid and a live event does not', async () => {
    const previousSecret = process.env.STRIPE_SECRET_KEY
    const previousPublishable = process.env.STRIPE_PUBLISHABLE_KEY
    const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET
    const webhookSecret = 'whsec_test_not_a_real_secret'
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-hook-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await sign(base, 'demo-ivy', 'Ivy Chen')
      const payload = JSON.stringify({
        type: 'checkout.session.completed',
        livemode: false,
        data: {
          object: {
            id: 'cs_test_hook',
            livemode: false,
            payment_status: 'paid',
            amount_total: 17900,
            metadata: { payToken: 'demo-ivy' },
          },
        },
      })
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', webhookSecret).update(`${timestamp}.${payload}`).digest('hex')
      assert.equal(verifyStripeWebhook(payload, `t=${timestamp},v1=${signature}`, webhookSecret), true)
      const bad = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=00` },
        body: payload,
      })
      assert.equal(bad.status, 400)

      const livePayload = JSON.stringify({
        type: 'checkout.session.completed',
        livemode: true,
        data: { object: { id: 'cs_live_hook', livemode: true, payment_status: 'paid', amount_total: 17900, metadata: { payToken: 'demo-ivy' } } },
      })
      const liveSig = createHmac('sha256', webhookSecret).update(`${timestamp}.${livePayload}`).digest('hex')
      const live = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${liveSig}` },
        body: livePayload,
      })
      assert.equal(live.status, 200)
      const stillOpen = await j(`${base}/api/pay/demo-ivy`)
      assert.notEqual(stillOpen.body.state, 'paid')
      assert.equal(stillOpen.body.balance, 179)

      const ok = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(ok.status, 200)
      const paid = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(paid.body.state, 'paid')
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 0)
      const again = await fetch(`${base}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
        body: payload,
      })
      assert.equal(again.status, 200)
    } finally {
      if (previousSecret == null) delete process.env.STRIPE_SECRET_KEY
      else process.env.STRIPE_SECRET_KEY = previousSecret
      if (previousPublishable == null) delete process.env.STRIPE_PUBLISHABLE_KEY
      else process.env.STRIPE_PUBLISHABLE_KEY = previousPublishable
      if (previousWebhook == null) delete process.env.STRIPE_WEBHOOK_SECRET
      else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook
      await close()
    }
  })

  test('credit cards pay the fee, and debit, prepaid, and non-card methods do not', async () => {
    const previous = process.env.SURCHARGE_ENABLED
    const previousStart = process.env.SURCHARGE_START_DATE
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-fund-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const over = await j(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ cardSurchargePercent: 4 }),
      })
      assert.equal(over.status, 400)

      await sign(base, 'demo-ivy', 'Ivy Chen')
      const debit = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 0, last4: '4242', funding: 'debit' }),
      })
      assert.equal(debit.status, 200)
      const debitInvoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(debitInvoice.body.surcharge, 0)
      assert.equal(debitInvoice.body.total, 179)

      const hope = await j(`${base}/api/pay/demo-hope`)
      assert.equal(hope.body.payOverTime, true)
      assert.equal(hope.body.balance, 657)
      const ivy = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(ivy.body.payOverTime, false)

      await sign(base, 'demo-hope', 'Nina Patel')
      const prepaid = await j(`${base}/api/pay/demo-hope`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 0, last4: '4242', funding: 'prepaid' }),
      })
      assert.equal(prepaid.status, 200)
      const prepaidInvoice = await j(`${base}/api/pay/demo-hope/invoice`)
      assert.equal(prepaidInvoice.body.surcharge, 0)

      await j(`${base}/api/jobs/job_jordan/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Jordan Ellis', signatureDataUrl: signPng }) })
      const droppedLink = await j(`${base}/api/jobs/job_jordan/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const droppedToken = String(droppedLink.body.token)
      await sign(base, droppedToken, 'Jordan Ellis')
      for (const method of ['ach', 'crypto', 'cash_app']) {
        const dropped = await j(`${base}/api/pay/${droppedToken}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method, outcome: 'succeeded', tip: 0 }),
        })
        assert.equal(dropped.status, 400)
        assert.match(String(dropped.body.error), /not offered/)
      }

      await j(`${base}/api/jobs/job_priya/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signatureName: 'Priya Shah', signatureDataUrl: signPng }) })
      const klarnaLink = await j(`${base}/api/jobs/job_priya/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const klarnaToken = String(klarnaLink.body.token)
      await sign(base, klarnaToken, 'Priya Shah')
      const klarna = await j(`${base}/api/pay/${klarnaToken}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'klarna', outcome: 'succeeded', tip: 0 }),
      })
      assert.equal(klarna.status, 200)
      const klarnaInvoice = await j(`${base}/api/pay/${klarnaToken}/invoice`)
      assert.equal(klarnaInvoice.body.surcharge, 0)

      const check = await j(`${base}/api/pay/${klarnaToken}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'check', tip: 0 }),
      })
      assert.equal(check.status, 400)
      assert.match(String(check.body.error), /not accepted/)
    } finally {
      if (previous == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previous
      if (previousStart == null) delete process.env.SURCHARGE_START_DATE
      else process.env.SURCHARGE_START_DATE = previousStart
      await close()
    }
  })

  test('a sale refund returns the surcharge in proportion to the refunded amount', async () => {
    const previous = process.env.SURCHARGE_ENABLED
    const previousStart = process.env.SURCHARGE_START_DATE
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-refund-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await sign(base, 'demo-ivy', 'Ivy Chen')
      const paid = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 0, last4: '4242', funding: 'credit' }),
      })
      assert.equal(paid.status, 200)
      const boot = await j(`${base}/api/bootstrap`)
      const payment = (boot.body.payments as { id: string; jobId: string; surcharge: number; amount: number; tip: number }[])
        .find((entry) => entry.jobId === 'job_ivy')
      assert.equal(payment?.surcharge, 5.37)
      const total = (payment?.amount ?? 0) + (payment?.surcharge ?? 0) + (payment?.tip ?? 0)
      const half = Math.round((total / 2) * 100) / 100
      const refunded = await j(`${base}/api/payments/${payment!.id}/refund`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ amount: half }),
      })
      assert.equal(refunded.status, 200)
      assert.equal(refunded.body.surchargeRefund, proportionalSurchargeRefund(5.37, total, half))
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.body.surcharge, Math.round((5.37 - Number(refunded.body.surchargeRefund)) * 100) / 100)
    } finally {
      if (previous == null) delete process.env.SURCHARGE_ENABLED
      else process.env.SURCHARGE_ENABLED = previous
      if (previousStart == null) delete process.env.SURCHARGE_START_DATE
      else process.env.SURCHARGE_START_DATE = previousStart
      await close()
    }
  })

  test('a processing payment is not invoiced until it succeeds', async () => {
    const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET
    const webhookSecret = 'whsec_test_not_a_real_secret'
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-ach-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await sign(base, 'demo-ivy', 'Ivy Chen')
      const timestamp = Math.floor(Date.now() / 1000)
      async function send(type: string, status: string) {
        const payload = JSON.stringify({
          type,
          livemode: false,
          data: {
            object: {
              id: 'pi_test_ach',
              livemode: false,
              status,
              amount: 17900,
              metadata: { payToken: 'demo-ivy', surchargeCents: '0', tipCents: '0' },
            },
          },
        })
        const signature = createHmac('sha256', webhookSecret).update(`${timestamp}.${payload}`).digest('hex')
        return fetch(`${base}/api/stripe/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${signature}` },
          body: payload,
        })
      }
      const processing = await send('payment_intent.processing', 'processing')
      assert.equal(processing.status, 200)
      const waiting = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(waiting.body.state, 'pending')
      assert.equal(waiting.body.balance, 179)
      const early = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(early.status, 404)

      const failed = await send('payment_intent.payment_failed', 'requires_payment_method')
      assert.equal(failed.status, 200)
      const stillOpen = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(stillOpen.status, 404)

      const again = await send('payment_intent.processing', 'processing')
      assert.equal(again.status, 200)
      const succeeded = await send('payment_intent.succeeded', 'succeeded')
      assert.equal(succeeded.status, 200)
      const paid = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(paid.body.state, 'paid')
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.status, 200)
      assert.equal(invoice.body.surcharge, 0)
    } finally {
      if (previousWebhook == null) delete process.env.STRIPE_WEBHOOK_SECRET
      else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook
      await close()
    }
  })
})
