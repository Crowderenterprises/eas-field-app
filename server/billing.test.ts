import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { cardSurchargeAmount, surchargePercentFromEnv } from '../shared/billing.ts'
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
  test('surcharge math leaves tips and zelle alone and can be zero', () => {
    assert.equal(surchargePercentFromEnv({}), 3)
    assert.equal(surchargePercentFromEnv({ CARD_SURCHARGE_PERCENT: '0' }), 0)
    assert.equal(cardSurchargeAmount(179, 3), 5.37)
    assert.equal(cardSurchargeAmount(179, 0), 0)
    assert.equal(cardSurchargeAmount(100, 3), 3)
  })

  test('pay page requires a signature, records the surcharge, and previews the invoice', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-bill-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const unsigned = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 10, last4: '4242' }),
      })
      assert.equal(unsigned.status, 400)
      assert.match(String(unsigned.body.error), /Sign/)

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
        body: JSON.stringify({ method: 'card', outcome: 'succeeded', tip: 10, last4: '4242' }),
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
      assert.equal(photos.length, 1)
      assert.equal(photos[0]?.label, 'After')
      assert.match(photos[0]?.dataUrl ?? '', /^data:image\/jpeg;base64,/)
      assert.match(String(invoice.body.preview), /Would be texted and emailed to the customer/)
      assert.equal(invoice.body.phone, '(470) 470-4078')
      assert.equal(invoice.body.email, 'support@expressairsolutions.com')
      assert.equal(JSON.stringify(invoice.body).includes(blocked), false)
      const queue = boot.body.crmOutbox as { reason: string }[]
      assert.ok(queue.every((entry) => entry.reason === 'not_configured'))
    } finally {
      await close()
    }
  })

  test('a zero surcharge stays off the card total', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zero-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const saved = await j(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'owner' },
        body: JSON.stringify({ cardSurchargePercent: 0 }),
      })
      assert.equal(saved.status, 200)
      assert.equal((saved.body as { cardSurchargePercent: number }).cardSurchargePercent, 0)
      await sign(base, 'demo-ivy', 'Ivy Chen')
      const paid = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0 }),
      })
      assert.equal(paid.status, 200)
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.body.surcharge, 0)
      assert.equal(invoice.body.total, 179)
    } finally {
      await close()
    }
  })

  test('zelle has no surcharge and no invoice until the office confirms', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-zelle-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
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
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician' },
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
      const link = await j(`${base}/api/jobs/job_camila/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const token = String(link.body.token)
      await sign(base, token, 'Camila Ortiz')
      const paid = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'google_pay', outcome: 'succeeded', tip: 0 }),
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
            amount_total: 18437,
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
        data: { object: { id: 'cs_live_hook', livemode: true, payment_status: 'paid', amount_total: 18437, metadata: { payToken: 'demo-ivy' } } },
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
      assert.equal(invoice.body.surcharge, 5.37)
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
})
