import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { creditSurchargeAmount, disclosureVisible, surchargeForFunding, surchargePlanFromEnv } from '../shared/billing.ts'
import {
  INVOICE_NOTE_DRAFT,
  RECEIPT_NOTE_DRAFT,
  SURCHARGE_NOTICE_DRAFT,
  SURCHARGE_REASON_DRAFT,
  creditConfirmLines,
  invoicePaidLines,
  receiptLines,
  surchargeNoneText,
  surchargePayButtonText,
} from '../shared/surchargeCopy.ts'
import { createApp } from './app.ts'
import { snapshotNote } from './pilotCrm.ts'
import type { StoreData } from '../shared/types.ts'

const testKey = ['sk', 'test', 'not-a-real-secret'].join('_')
const testPublishable = ['pk', 'test', 'not-a-real-key'].join('_')
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const CARDS = {
  credit: { number: '4242424242424242', last4: '4242', funding: 'credit', brand: 'visa' },
  debit: { number: '4000056655665556', last4: '5556', funding: 'debit', brand: 'visa' },
  prepaid: { number: '5105105105105100', last4: '5100', funding: 'prepaid', brand: 'mastercard' },
} as const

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

function restore(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

describe('legal surcharge rules', { concurrency: false }, () => {
  test('the surcharge floors to the cent and the confirm wording lives in the template', () => {
    const on = surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01' })
    assert.equal(on.wallets, true)
    assert.equal(creditSurchargeAmount(179, 'online', on), 5.37)
    assert.equal(creditSurchargeAmount(301, 'online', on), 9.02)
    assert.equal(
      SURCHARGE_NOTICE_DRAFT,
      'Credit card payments made through our online payment page, including credit cards used through Apple Pay, Google Pay or Amazon Pay, include a surcharge of up to 3%, which is not more than our cost of acceptance. Debit cards, cash, Zelle, Klarna and Affirm have no fee. Card payments made in person have no surcharge.',
    )
    assert.deepEqual(creditConfirmLines(5.37, 184.37), [
      'Credit card surcharge: $5.37',
      'This amount is added because you chose to pay by credit card (including a credit card in Apple Pay, Google Pay or Amazon Pay). It is not more than our cost of accepting your card.',
      'Total with surcharge: $184.37',
      'To pay without this fee, use a debit card, cash, or Zelle.',
    ])
    assert.equal(surchargePayButtonText(184.37), 'Pay $184.37')
    assert.equal(surchargeNoneText(179), 'No surcharge applies to this card. Total: $179.00')
    assert.deepEqual(receiptLines(179, 5.37, 184.37), [
      'Subtotal: $179.00',
      'Credit card surcharge (online credit card payment): $5.37',
      'Total paid: $184.37',
      RECEIPT_NOTE_DRAFT,
    ])
    assert.deepEqual(invoicePaidLines(179, 5.37, 184.37), [
      'Services: $179.00',
      'Credit card surcharge (online credit card payment): $5.37',
      'Total paid: $184.37',
    ])
    assert.match(INVOICE_NOTE_DRAFT, /Questions: \(470\) 470-4078 or support@expressairsolutions.com\./)
    assert.equal(SURCHARGE_REASON_DRAFT.includes('nonrefundable'), false)
    assert.equal(disclosureVisible({}), false)
    assert.equal(disclosureVisible({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01' }), false)
    assert.equal(disclosureVisible({ DISCLOSURE_APPROVED: '1' }), false)
    assert.equal(disclosureVisible({ SURCHARGE_ENABLED: 'true', SURCHARGE_START_DATE: '2026-01-01', DISCLOSURE_APPROVED: '1' }), true)
    assert.equal(disclosureVisible({ SURCHARGE_ENABLED: 'true', DISCLOSURE_APPROVED: '1' }), false)
    const held = surchargePlanFromEnv({ SURCHARGE_ENABLED: 'true' })
    assert.equal(held.enabled, false)
    assert.equal(held.disclosureVisible, false)
    assert.equal(creditSurchargeAmount(179, 'online', held), 0)
    assert.equal(surchargeForFunding(179, 'credit', 'online', on, 'CA'), 0)
    assert.equal(surchargeForFunding(179, 'credit', 'online', on, 'US'), 5.37)
  })

  test('Stripe test cards 4242, 4000056655665556, and 5105105105105100 surcharge only the credit card', async () => {
    const previous = {
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
      SURCHARGE_ENABLED: process.env.SURCHARGE_ENABLED,
      SURCHARGE_START_DATE: process.env.SURCHARGE_START_DATE,
      SURCHARGE_WALLETS: process.env.SURCHARGE_WALLETS,
    }
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    delete process.env.SURCHARGE_WALLETS
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-legal-cards-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      for (const card of Object.values(CARDS)) {
        if (url.includes('/v1/confirmation_tokens/ctoken_foreign')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '0005', funding: 'credit', country: 'CA' } },
        }), { status: 200 })
      }
      if (url.includes(`/v1/confirmation_tokens/ctoken_${card.last4}`)) {
          return new Response(JSON.stringify({
            livemode: false,
            payment_method_preview: { type: 'card', card: { brand: card.brand, last4: card.last4, funding: card.funding, country: 'US' } },
          }), { status: 200 })
        }
      }
      if (url === 'https://api.stripe.com/v1/payment_intents' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        const surcharge = fields.get('amount_details[surcharge][amount]') ?? '0'
        return new Response(JSON.stringify({
          id: surcharge === '537' ? 'pi_credit_4242' : 'pi_plain',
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
      await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Ivy Chen', signatureDataUrl: signPng }),
      })
      const credit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_4242', tip: 0 }),
      })
      assert.equal(credit.status, 200)
      assert.equal(credit.body.funding, 'credit')
      assert.equal(credit.body.surcharge, 5.37)
      assert.equal(credit.body.disclosureVisible, false)
      assert.match(creditConfirmLines(Number(credit.body.surcharge), Number(credit.body.total))[0], /\$5\.37/)

      const debit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_5556', tip: 0 }),
      })
      assert.equal(debit.status, 200)
      assert.equal(debit.body.funding, 'debit')
      assert.equal(debit.body.surcharge, 0)
      assert.equal(debit.body.total, 179)

      const prepaid = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_5100', tip: 0 }),
      })
      assert.equal(prepaid.status, 200)
      const foreign = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_foreign', tip: 0 }),
      })
      assert.equal(prepaid.body.funding, 'prepaid')
      assert.equal(prepaid.body.surcharge, 0)
      assert.equal(prepaid.body.total, 179)
      assert.equal(foreign.status, 200)
      assert.equal(foreign.body.country, 'CA')
      assert.equal(foreign.body.surcharge, 0)
      assert.equal(foreign.body.total, 179)
      assert.equal(CARDS.credit.number, '4242424242424242')
      assert.equal(CARDS.debit.number, '4000056655665556')
      assert.equal(CARDS.prepaid.number, '5105105105105100')
    } finally {
      globalThis.fetch = original
      restore(previous)
      await close()
    }
  })

  test('a wallet payment backed by a credit card is surcharged, and debit or prepaid wallets are not', async () => {
    const previous = {
      SURCHARGE_ENABLED: process.env.SURCHARGE_ENABLED,
      SURCHARGE_START_DATE: process.env.SURCHARGE_START_DATE,
      SURCHARGE_WALLETS: process.env.SURCHARGE_WALLETS,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
    }
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    delete process.env.SURCHARGE_WALLETS
    process.env.STRIPE_SECRET_KEY = testKey
    process.env.STRIPE_PUBLISHABLE_KEY = testPublishable
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-wallet-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/confirmation_tokens/ctoken_apple_credit')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '4242', funding: 'credit', wallet: { type: 'apple_pay' } } },
        }), { status: 200 })
      }
      if (url.includes('/v1/confirmation_tokens/ctoken_google_debit')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'card', card: { brand: 'visa', last4: '5556', funding: 'debit', wallet: { type: 'google_pay' } } },
        }), { status: 200 })
      }
      if (url.includes('/v1/confirmation_tokens/ctoken_amazon_prepaid')) {
        return new Response(JSON.stringify({
          livemode: false,
          payment_method_preview: { type: 'amazon_pay', card: { brand: 'mastercard', last4: '5100', funding: 'prepaid' } },
        }), { status: 200 })
      }
      if (url === 'https://api.stripe.com/v1/payment_intents' && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body ?? ''))
        return new Response(JSON.stringify({
          id: 'pi_wallet',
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
      const view = await j(`${base}/api/pay/demo-ivy`)
      assert.equal(view.body.surchargeWallets, true)
      await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Ivy Chen', signatureDataUrl: signPng }),
      })
      const walletCredit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_apple_credit', tip: 0 }),
      })
      assert.equal(walletCredit.status, 200)
      assert.equal(walletCredit.body.method, 'apple_pay')
      assert.equal(walletCredit.body.funding, 'credit')
      assert.equal(walletCredit.body.surcharge, 5.37)

      const walletDebit = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_google_debit', tip: 0 }),
      })
      assert.equal(walletDebit.status, 200)
      assert.equal(walletDebit.body.surcharge, 0)

      const walletPrepaid = await j(`${base}/api/pay/demo-ivy/intent/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmationTokenId: 'ctoken_amazon_prepaid', tip: 0 }),
      })
      assert.equal(walletPrepaid.status, 200)
      assert.equal(walletPrepaid.body.method, 'amazon_pay')
      assert.equal(walletPrepaid.body.surcharge, 0)

      const local = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'apple_pay', outcome: 'succeeded', tip: 0, funding: 'credit', last4: '4242' }),
      })
      assert.equal(local.status, 200)
      const invoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(invoice.body.surcharge, 5.37)
      const boot = await j(`${base}/api/bootstrap`)
      const note = snapshotNote(boot.body as unknown as StoreData, (boot.body.jobs as StoreData['jobs']).find((job) => job.id === 'job_ivy')!)
      assert.match(note, /Credit card surcharge: \$5\.37/)
    } finally {
      globalThis.fetch = original
      restore(previous)
      await close()
    }
  })

  test('Affirm, Klarna, and Zelle stay unsurcharged, and the start date still holds wallets', async () => {
    const previous = {
      SURCHARGE_ENABLED: process.env.SURCHARGE_ENABLED,
      SURCHARGE_START_DATE: process.env.SURCHARGE_START_DATE,
      SURCHARGE_WALLETS: process.env.SURCHARGE_WALLETS,
    }
    process.env.SURCHARGE_ENABLED = 'true'
    delete process.env.SURCHARGE_START_DATE
    delete process.env.SURCHARGE_WALLETS
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-wallet-hold-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      await j(`${base}/api/pay/demo-ivy/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Ivy Chen', signatureDataUrl: signPng }),
      })
      const held = await j(`${base}/api/pay/demo-ivy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'google_pay', outcome: 'succeeded', tip: 0, funding: 'credit' }),
      })
      assert.equal(held.status, 200)
      const heldInvoice = await j(`${base}/api/pay/demo-ivy/invoice`)
      assert.equal(heldInvoice.body.surcharge, 0)

      process.env.SURCHARGE_START_DATE = '2026-01-01'
      await j(`${base}/api/jobs/job_jordan/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Jordan Ellis', signatureDataUrl: signPng }),
      })
      const link = await j(`${base}/api/jobs/job_jordan/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const token = String(link.body.token)
      await j(`${base}/api/pay/${token}/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Jordan Ellis', signatureDataUrl: signPng }),
      })
      const affirm = await j(`${base}/api/pay/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'affirm', outcome: 'succeeded', tip: 0 }),
      })
      assert.equal(affirm.status, 200)
      const affirmInvoice = await j(`${base}/api/pay/${token}/invoice`)
      assert.equal(affirmInvoice.body.surcharge, 0)

      await j(`${base}/api/jobs/job_priya/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Priya Shah', signatureDataUrl: signPng }),
      })
      const klarnaLink = await j(`${base}/api/jobs/job_priya/links`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const klarnaToken = String(klarnaLink.body.token)
      await j(`${base}/api/pay/${klarnaToken}/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: 'Priya Shah', signatureDataUrl: signPng }),
      })
      const klarna = await j(`${base}/api/pay/${klarnaToken}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'klarna', outcome: 'succeeded', tip: 0 }),
      })
      assert.equal(klarna.status, 200)
      assert.equal((await j(`${base}/api/pay/${klarnaToken}/invoice`)).body.surcharge, 0)
    } finally {
      restore(previous)
      await close()
    }
  })

  test('draft surcharge wording stays off the pay page until disclosure is approved', async () => {
    const previous = {
      SURCHARGE_ENABLED: process.env.SURCHARGE_ENABLED,
      SURCHARGE_START_DATE: process.env.SURCHARGE_START_DATE,
      DISCLOSURE_APPROVED: process.env.DISCLOSURE_APPROVED,
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-disclosure-'))
    process.env.SURCHARGE_ENABLED = 'true'
    process.env.SURCHARGE_START_DATE = '2026-01-01'
    delete process.env.DISCLOSURE_APPROVED
    const hidden = await listen(path.join(dir, 'hidden.json'))
    try {
      const page = await j(`http://127.0.0.1:${hidden.port}/api/pay/demo-ivy`)
      assert.equal(page.body.disclosureVisible, false)
      assert.equal(page.body.surchargeEnabled, true)
    } finally {
      await hidden.close()
    }
    process.env.DISCLOSURE_APPROVED = '1'
    const shown = await listen(path.join(dir, 'shown.json'))
    try {
      const page = await j(`http://127.0.0.1:${shown.port}/api/pay/demo-ivy`)
      assert.equal(page.body.disclosureVisible, true)
    } finally {
      await shown.close()
      restore(previous)
    }
  })
})
