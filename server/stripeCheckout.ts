/**
 * Stripe test payments for the customer pay link.
 * A missing key leaves the page on the built-in test buttons.
 * A live key is refused and never sent to Stripe.
 * The pay page uses the Payment Element with a deferred intent and automatic payment methods.
 * ACH, crypto, and Cash App Pay are excluded. The credit-card fee is decided from card.funding before the customer confirms.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { CardFunding } from '../shared/billing.ts'
import { EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES } from '../shared/payMethods.ts'
import type { PayMethod } from '../shared/types.ts'

const CHECKOUT_URL = 'https://api.stripe.com/v1/checkout/sessions'
const INTENT_URL = 'https://api.stripe.com/v1/payment_intents'
const TOKEN_URL = 'https://api.stripe.com/v1/confirmation_tokens'
const METHOD_URL = 'https://api.stripe.com/v1/payment_methods'
const STRIPE_VERSION = '2026-03-25.preview'

export type KeyKind = 'missing' | 'test' | 'live' | 'invalid'

export type CheckoutStart =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'stripe_error' | 'amount' }
  | { ok: true; url: string; id: string }

export type PayKind = Exclude<PayMethod, 'tap_to_pay' | 'zelle'>

export type MethodRead = {
  method: PayKind
  funding: CardFunding | 'non_card'
  last4: string
  brand: string
}

export type CheckoutRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'unpaid' | 'processing' | 'failed' | 'mismatch' | 'stripe_error' }
  | ({ ok: true; amountCents: number; paymentIntentId: string; status: 'paid' | 'processing' } & MethodRead)

export type TokenRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'stripe_error' }
  | ({ ok: true } & MethodRead)

export type IntentStart =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'stripe_error' | 'amount' | 'surcharge' }
  | { ok: true; id: string; clientSecret: string; amountCents: number; surchargeCents: number; status: string }

export type IntentRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'stripe_error' }
  | { ok: true; id: string; status: string; amountCents: number; clientSecret: string; payToken: string; surchargeCents: number; tipCents: number }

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

export function stripePlan(env: NodeJS.ProcessEnv = process.env): { mode: 'local' | 'stripe_test'; liveCharges: false; publishableKey: string } {
  const secret = stripeKeyKind(env.STRIPE_SECRET_KEY)
  const publishable = publishableKeyKind(env.STRIPE_PUBLISHABLE_KEY)
  const mode = secret === 'test' && publishable === 'test' ? 'stripe_test' : 'local'
  return {
    mode,
    liveCharges: false,
    publishableKey: mode === 'stripe_test' ? (env.STRIPE_PUBLISHABLE_KEY ?? '').trim() : '',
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

function keyProblem(secret: string): 'not_configured' | 'live_key' | 'invalid_key' | null {
  const kind = stripeKeyKind(secret)
  if (kind === 'live') return 'live_key'
  if (kind === 'invalid') return 'invalid_key'
  if (kind === 'missing') return 'not_configured'
  return null
}

function authHeaders(secret: string, form = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret.trim()}`,
    'Stripe-Version': STRIPE_VERSION,
  }
  if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded'
  return headers
}

export function methodFromStripe(preview: {
  type?: string
  card?: { brand?: string; last4?: string; funding?: string; wallet?: { type?: string } | null } | null
  us_bank_account?: { last4?: string } | null
} | null | undefined): MethodRead {
  const type = preview?.type ?? ''
  const wallet = preview?.card?.wallet?.type
  const last4 = preview?.card?.last4 && /^\d{4}$/.test(preview.card.last4)
    ? preview.card.last4
    : preview?.us_bank_account?.last4 && /^\d{4}$/.test(preview.us_bank_account.last4)
      ? preview.us_bank_account.last4
      : ''
  if (type === 'us_bank_account') return { method: 'ach', funding: 'non_card', last4, brand: 'US bank account' }
  if (type === 'klarna') return { method: 'klarna', funding: 'non_card', last4: '', brand: 'Klarna' }
  if (type === 'affirm') return { method: 'affirm', funding: 'non_card', last4: '', brand: 'Affirm' }
  if (type === 'cashapp') return { method: 'cash_app', funding: 'non_card', last4: '', brand: 'Cash App Pay' }
  if (type === 'amazon_pay') return { method: 'amazon_pay', funding: 'non_card', last4: '', brand: 'Amazon Pay' }
  if (type === 'crypto') return { method: 'crypto', funding: 'non_card', last4: '', brand: 'Crypto' }
  if (type === 'link' && !preview?.card) return { method: 'link', funding: 'non_card', last4: '', brand: 'Link' }
  const fundingRaw = preview?.card?.funding
  const funding: CardFunding = fundingRaw === 'credit' || fundingRaw === 'debit' || fundingRaw === 'prepaid' ? fundingRaw : 'unknown'
  const method: PayKind = wallet === 'apple_pay' ? 'apple_pay' : wallet === 'google_pay' ? 'google_pay' : wallet === 'link' ? 'link' : 'card'
  const brand = preview?.card?.brand?.slice(0, 20) || (method === 'apple_pay' ? 'Apple Pay' : method === 'google_pay' ? 'Google Pay' : method === 'link' ? 'Link' : 'Card')
  return { method, funding: method === 'link' && funding !== 'credit' ? 'non_card' : funding, last4, brand }
}

export async function createStripeTestCheckout(
  input: { secret: string; token: string; jobId: string; lines: { name: string; amountCents: number }[]; successUrl: string; cancelUrl: string },
  fetchImpl: FetchLike = fetch,
): Promise<CheckoutStart> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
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
    'payment_intent_data[metadata][payToken]': input.token,
    'payment_intent_data[metadata][jobId]': input.jobId,
  }
  EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.forEach((type, index) => {
    fields[`excluded_payment_method_types[${index}]`] = type
  })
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
      headers: authHeaders(input.secret, true),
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
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!/^cs_test_[A-Za-z0-9_]+$/.test(input.sessionId)) return { ok: false, reason: 'mismatch' }
  let response: Response
  try {
    const url = `${CHECKOUT_URL}/${input.sessionId}?expand[]=payment_intent.payment_method`
    response = await fetchImpl(url, { headers: authHeaders(input.secret) })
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
    payment_intent?: {
      id?: string
      status?: string
      payment_method?: {
        type?: string
        card?: { brand?: string; last4?: string; funding?: string; wallet?: { type?: string } | null } | null
        us_bank_account?: { last4?: string } | null
      } | string
    } | string
  } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  const token = payload.metadata?.payToken || payload.client_reference_id || ''
  if (token !== input.token) return { ok: false, reason: 'mismatch' }
  const intent = payload.payment_intent && typeof payload.payment_intent === 'object' ? payload.payment_intent : null
  const intentStatus = intent?.status ?? ''
  if (intentStatus === 'requires_payment_method' || intentStatus === 'canceled') return { ok: false, reason: 'failed' }
  const processing = payload.payment_status !== 'paid' && intentStatus === 'processing'
  if (payload.payment_status !== 'paid' && !processing) return { ok: false, reason: 'unpaid' }
  const amountCents = payload.amount_total
  if (typeof amountCents !== 'number' || !Number.isInteger(amountCents)) return { ok: false, reason: 'mismatch' }
  const paymentMethod = intent?.payment_method && typeof intent.payment_method === 'object' ? intent.payment_method : null
  const read = methodFromStripe(paymentMethod)
  return {
    ok: true,
    amountCents,
    paymentIntentId: intent?.id && /^pi_[A-Za-z0-9_]+$/.test(intent.id) ? intent.id : '',
    status: payload.payment_status === 'paid' ? 'paid' : 'processing',
    ...read,
  }
}

export async function readStripeConfirmationToken(
  input: { secret: string; confirmationTokenId: string },
  fetchImpl: FetchLike = fetch,
): Promise<TokenRead> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!/^ctoken_[A-Za-z0-9_]+$/.test(input.confirmationTokenId)) return { ok: false, reason: 'mismatch' }
  let response: Response
  try {
    response = await fetchImpl(`${TOKEN_URL}/${input.confirmationTokenId}`, { headers: authHeaders(input.secret) })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as {
    livemode?: boolean
    payment_method_preview?: {
      type?: string
      card?: { brand?: string; last4?: string; funding?: string; wallet?: { type?: string } | null } | null
      us_bank_account?: { last4?: string } | null
    }
  } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  if (!payload.payment_method_preview) return { ok: false, reason: 'mismatch' }
  return { ok: true, ...methodFromStripe(payload.payment_method_preview) }
}

export async function createStripeTestIntent(
  input: {
    secret: string
    token: string
    jobId: string
    amountCents: number
    surchargeCents: number
    tipCents: number
    balanceCents: number
  },
  fetchImpl: FetchLike = fetch,
): Promise<IntentStart> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!Number.isInteger(input.amountCents) || input.amountCents < 50 || input.amountCents > 99999999) return { ok: false, reason: 'amount' }
  if (!Number.isInteger(input.surchargeCents) || input.surchargeCents < 0) return { ok: false, reason: 'surcharge' }
  const fields: Record<string, string> = {
    amount: String(input.amountCents),
    currency: 'usd',
    'automatic_payment_methods[enabled]': 'true',
    'metadata[payToken]': input.token,
    'metadata[jobId]': input.jobId,
    'metadata[tipCents]': String(input.tipCents),
    'metadata[balanceCents]': String(input.balanceCents),
    'metadata[surchargeCents]': String(input.surchargeCents),
  }
  EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.forEach((type, index) => {
    fields[`excluded_payment_method_types[${index}]`] = type
  })
  if (input.surchargeCents > 0) {
    fields['amount_details[surcharge][amount]'] = String(input.surchargeCents)
    fields['amount_details[surcharge][enforce_validation]'] = 'enabled'
  }
  let response: Response
  try {
    response = await fetchImpl(INTENT_URL, {
      method: 'POST',
      headers: authHeaders(input.secret, true),
      body: new URLSearchParams(fields).toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as {
    id?: string
    client_secret?: string
    livemode?: boolean
    amount?: number
    status?: string
    amount_details?: { surcharge?: { maximum_amount?: number; status?: string } }
  } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  if (!payload.id?.startsWith('pi_') || !payload.client_secret?.includes('_secret_')) return { ok: false, reason: 'stripe_error' }
  const maximum = payload.amount_details?.surcharge?.maximum_amount
  if (input.surchargeCents > 0 && typeof maximum === 'number' && input.surchargeCents > maximum) {
    return { ok: false, reason: 'surcharge' }
  }
  return {
    ok: true,
    id: payload.id,
    clientSecret: payload.client_secret,
    amountCents: typeof payload.amount === 'number' ? payload.amount : input.amountCents,
    surchargeCents: input.surchargeCents,
    status: payload.status ?? '',
  }
}

export async function confirmStripeTestIntent(
  input: { secret: string; paymentIntentId: string; confirmationTokenId: string; returnUrl: string; amountCents: number; surchargeCents: number },
  fetchImpl: FetchLike = fetch,
): Promise<IntentRead> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!/^pi_[A-Za-z0-9_]+$/.test(input.paymentIntentId) || !/^ctoken_[A-Za-z0-9_]+$/.test(input.confirmationTokenId)) {
    return { ok: false, reason: 'mismatch' }
  }
  const fields: Record<string, string> = {
    confirmation_token: input.confirmationTokenId,
    return_url: input.returnUrl,
    amount: String(input.amountCents),
  }
  if (input.surchargeCents > 0) {
    fields['amount_details[surcharge][amount]'] = String(input.surchargeCents)
    fields['amount_details[surcharge][enforce_validation]'] = 'enabled'
  }
  let response: Response
  try {
    response = await fetchImpl(`${INTENT_URL}/${input.paymentIntentId}/confirm`, {
      method: 'POST',
      headers: authHeaders(input.secret, true),
      body: new URLSearchParams(fields).toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  return readIntentPayload(await response.json().catch(() => null) as Parameters<typeof readIntentPayload>[0])
}

export async function readStripeTestIntent(
  input: { secret: string; paymentIntentId: string },
  fetchImpl: FetchLike = fetch,
): Promise<IntentRead> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!/^pi_[A-Za-z0-9_]+$/.test(input.paymentIntentId)) return { ok: false, reason: 'mismatch' }
  let response: Response
  try {
    response = await fetchImpl(`${INTENT_URL}/${input.paymentIntentId}`, { headers: authHeaders(input.secret) })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  return readIntentPayload(await response.json().catch(() => null) as Parameters<typeof readIntentPayload>[0])
}

export async function readStripePaymentMethod(
  input: { secret: string; paymentMethodId: string },
  fetchImpl: FetchLike = fetch,
): Promise<TokenRead> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!/^pm_[A-Za-z0-9_]+$/.test(input.paymentMethodId)) return { ok: false, reason: 'mismatch' }
  let response: Response
  try {
    response = await fetchImpl(`${METHOD_URL}/${input.paymentMethodId}`, { headers: authHeaders(input.secret) })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as {
    livemode?: boolean
    type?: string
    card?: { brand?: string; last4?: string; funding?: string; wallet?: { type?: string } | null } | null
    us_bank_account?: { last4?: string } | null
  } | null
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  return { ok: true, ...methodFromStripe(payload) }
}

function readIntentPayload(payload: {
  id?: string
  client_secret?: string
  livemode?: boolean
  amount?: number
  status?: string
  metadata?: { payToken?: string; surchargeCents?: string; tipCents?: string }
} | null): IntentRead {
  if (!payload || payload.livemode === true) return { ok: false, reason: 'live_session' }
  if (!payload.id?.startsWith('pi_') || typeof payload.amount !== 'number' || !Number.isInteger(payload.amount)) {
    return { ok: false, reason: 'mismatch' }
  }
  return {
    ok: true,
    id: payload.id,
    status: payload.status ?? '',
    amountCents: payload.amount,
    clientSecret: payload.client_secret ?? '',
    payToken: payload.metadata?.payToken ?? '',
    surchargeCents: Number(payload.metadata?.surchargeCents ?? 0) || 0,
    tipCents: Number(payload.metadata?.tipCents ?? 0) || 0,
  }
}
