/**
 * Stripe test Checkout for the customer pay link.
 * A missing key leaves the page on the built-in test buttons.
 * A live key is refused and never sent to Stripe.
 * Apple Pay and Google Pay show on Stripe Checkout next to the card when the Stripe account has those wallets on.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

const CHECKOUT_URL = 'https://api.stripe.com/v1/checkout/sessions'

export type KeyKind = 'missing' | 'test' | 'live' | 'invalid'

export type CheckoutStart =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'stripe_error' | 'amount' }
  | { ok: true; url: string; id: string }

export type CheckoutWallet = 'card' | 'apple_pay' | 'google_pay'

export type CheckoutRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'unpaid' | 'mismatch' | 'stripe_error' }
  | { ok: true; amountCents: number; last4: string; brand: string; wallet: CheckoutWallet }

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export function stripeKeyKind(secret: string | undefined | null): KeyKind {
  const key = secret?.trim() ?? ''
  if (!key) return 'missing'
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test'
  return 'invalid'
}

export function publishableKeyKind(key: string | undefined | null): KeyKind {
  const value = key?.trim() ?? ''
  if (!value) return 'missing'
  if (value.startsWith('pk_live_')) return 'live'
  if (value.startsWith('pk_test_')) return 'test'
  return 'invalid'
}

export function stripePlan(env: NodeJS.ProcessEnv = process.env): { mode: 'local' | 'stripe_test'; liveCharges: false } {
  const secret = stripeKeyKind(env.STRIPE_SECRET_KEY)
  const publishable = publishableKeyKind(env.STRIPE_PUBLISHABLE_KEY)
  return {
    mode: secret === 'test' && publishable === 'test' ? 'stripe_test' : 'local',
    liveCharges: false,
  }
}

export function verifyStripeWebhook(rawBody: string, header: string, secret: string, now = Date.now()): boolean {
  if (!secret.trim() || !header || !rawBody) return false
  const parts = Object.fromEntries(header.split(',').map((part) => {
    const [key, ...rest] = part.trim().split('=')
    return [key, rest.join('=')]
  }))
  const timestamp = Number(parts.t)
  const signature = parts.v1 ?? ''
  if (!Number.isFinite(timestamp) || !signature) return false
  if (Math.abs(now / 1000 - timestamp) > 300) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(signature, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function stripeCheckoutUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'checkout.stripe.com'
  } catch {
    return false
  }
}

export async function createStripeTestCheckout(
  input: { secret: string; token: string; jobId: string; lines: { name: string; amountCents: number }[]; successUrl: string; cancelUrl: string },
  fetchImpl: FetchLike = fetch,
): Promise<CheckoutStart> {
  const kind = stripeKeyKind(input.secret)
  if (kind === 'live') return { ok: false, reason: 'live_key' }
  if (kind === 'invalid' || kind === 'missing') return { ok: false, reason: kind === 'invalid' ? 'invalid_key' : 'not_configured' }
  const lines = input.lines.filter((line) => Number.isInteger(line.amountCents) && line.amountCents > 0)
  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0)
  if (lines.length === 0 || amountCents < 50 || amountCents > 99999999) {
    return { ok: false, reason: 'amount' }
  }
  const fields: Record<string, string> = {
    mode: 'payment',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.token,
    'metadata[payToken]': input.token,
    'metadata[jobId]': input.jobId,
    'payment_method_types[0]': 'card',
  }
  lines.forEach((line, index) => {
    fields[`line_items[${index}][quantity]`] = '1'
    fields[`line_items[${index}][price_data][currency]`] = 'usd'
    fields[`line_items[${index}][price_data][unit_amount]`] = String(line.amountCents)
    fields[`line_items[${index}][price_data][product_data][name]`] = line.name
  })
  const body = new URLSearchParams(fields)
  let response: Response
  try {
    response = await fetchImpl(CHECKOUT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.secret.trim()}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as { id?: string; url?: string; livemode?: boolean } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  if (!payload.id?.startsWith('cs_test_') || !payload.url || !stripeCheckoutUrl(payload.url)) {
    return { ok: false, reason: 'stripe_error' }
  }
  return { ok: true, url: payload.url, id: payload.id }
}

export async function readStripeTestCheckout(
  input: { secret: string; sessionId: string; token: string },
  fetchImpl: FetchLike = fetch,
): Promise<CheckoutRead> {
  const kind = stripeKeyKind(input.secret)
  if (kind === 'live') return { ok: false, reason: 'live_key' }
  if (kind !== 'test') return { ok: false, reason: kind === 'invalid' ? 'invalid_key' : 'not_configured' }
  if (!/^cs_test_[A-Za-z0-9_]+$/.test(input.sessionId)) return { ok: false, reason: 'mismatch' }
  let response: Response
  try {
    const url = `${CHECKOUT_URL}/${input.sessionId}?expand[]=payment_intent.payment_method`
    response = await fetchImpl(url, { headers: { Authorization: `Bearer ${input.secret.trim()}` } })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as {
    livemode?: boolean
    payment_status?: string
    amount_total?: number
    client_reference_id?: string
    metadata?: { payToken?: string }
    payment_intent?: { payment_method?: { card?: { brand?: string; last4?: string; wallet?: { type?: string } | null } } }
  } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  if (payload.payment_status !== 'paid') return { ok: false, reason: 'unpaid' }
  const token = payload.metadata?.payToken || payload.client_reference_id || ''
  if (token !== input.token) return { ok: false, reason: 'mismatch' }
  const amountCents = payload.amount_total
  if (typeof amountCents !== 'number' || !Number.isInteger(amountCents)) return { ok: false, reason: 'mismatch' }
  const card = payload.payment_intent?.payment_method?.card
  const walletType = card?.wallet?.type
  const wallet: CheckoutWallet = walletType === 'apple_pay' ? 'apple_pay' : walletType === 'google_pay' ? 'google_pay' : 'card'
  const last4 = card?.last4 && /^\d{4}$/.test(card.last4) ? card.last4 : ''
  const brand = card?.brand?.slice(0, 20) || (wallet === 'card' ? 'Card' : wallet === 'apple_pay' ? 'Apple Pay' : 'Google Pay')
  return { ok: true, amountCents, last4, brand, wallet }
}
