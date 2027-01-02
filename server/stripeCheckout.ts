/**
 * Stripe test payments for the customer pay link.
 * A missing key leaves the page on the built-in test buttons.
 * A live key is refused and never sent to Stripe.
 * The pay page uses the Payment Element with a deferred intent and automatic payment methods.
 * ACH, crypto, and Cash App Pay are excluded. The credit-card fee is decided from card.funding before the customer confirms.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import type { CardFunding } from '../shared/billing.ts'
import { EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES, ONE_TIME_CHECKOUT_FIELDS } from '../shared/payMethods.ts'
import type { PayMethod } from '../shared/types.ts'

const CHECKOUT_URL = 'https://api.stripe.com/v1/checkout/sessions'
const INTENT_URL = 'https://api.stripe.com/v1/payment_intents'
const TOKEN_URL = 'https://api.stripe.com/v1/confirmation_tokens'
const METHOD_URL = 'https://api.stripe.com/v1/payment_methods'
const CHARGE_URL = 'https://api.stripe.com/v1/charges'
const STRIPE_VERSION = '2026-03-25.preview'

export type KeyKind = 'missing' | 'test' | 'live' | 'invalid'

export type CheckoutStart =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'stripe_error' | 'amount'; detail?: string }
  | { ok: true; url: string; id: string }

export type PayKind = Exclude<PayMethod, 'tap_to_pay' | 'zelle' | 'cash'>

export type MethodRead = {
  method: PayKind
  funding: CardFunding | 'non_card'
  last4: string
  brand: string
  country: string
}

export type CheckoutRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'unpaid' | 'processing' | 'failed' | 'mismatch' | 'stripe_error' }
  | ({ ok: true; amountCents: number; paymentIntentId: string; status: 'paid' | 'processing' } & MethodRead)

export type TokenRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'stripe_error' }
  | ({ ok: true } & MethodRead)

export type IntentStart =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'stripe_error' | 'amount' }
  | { ok: true; id: string; clientSecret: string; amountCents: number; surchargeCents: number; status: string }

export type IntentRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'stripe_error' }
  | { ok: true; id: string; status: string; amountCents: number; clientSecret: string; payToken: string; surchargeCents: number; tipCents: number }

export type TapPaymentRead =
  | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'unpaid' | 'stripe_error' }
  | {
    ok: true
    paymentId: string
    chargeId: string
    paymentIntentId: string
    amountCents: number
    currency: string
    metadata: Record<string, string>
    funding: string
    last4: string
    brand: string
  }

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export function stripeKeyKind(secret: string | undefined | null): KeyKind {
  const key = secret?.trim() ?? ''
  if (!key) return 'missing'
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_') || key.startsWith('rkcs_test_')) return 'test'
  return 'invalid'
}

export function publishableKeyKind(key: string | undefined | null): KeyKind {
  const value = key?.trim() ?? ''
  if (!value) return 'missing'
  if (value.startsWith('pk_live_')) return 'live'
  if (value.startsWith('pk_test_')) return 'test'
  return 'invalid'
}

export function livePaymentsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LIVE_PAYMENTS === '1'
}

export function stripePlan(env: NodeJS.ProcessEnv = process.env): { mode: 'local' | 'stripe_test' | 'stripe_live'; liveCharges: boolean; publishableKey: string } {
  const secret = stripeKeyKind(env.STRIPE_SECRET_KEY)
  const publishable = publishableKeyKind(env.STRIPE_PUBLISHABLE_KEY)
  const live = livePaymentsOn(env) && secret === 'live' && publishable === 'live'
  const mode = live ? 'stripe_live' : secret === 'test' && publishable === 'test' ? 'stripe_test' : 'local'
  return {
    mode,
    liveCharges: live,
    publishableKey: mode === 'local' ? '' : (env.STRIPE_PUBLISHABLE_KEY ?? '').trim(),
  }
}

export function stripeModeReady(env: NodeJS.ProcessEnv = process.env): boolean {
  const mode = stripePlan(env).mode
  return mode === 'stripe_test' || mode === 'stripe_live'
}

export function verifyStripeWebhook(rawBody: string, header: string, secret: string, now = Date.now()): boolean {
  if (!secret.trim() || !header || !rawBody) return false
  let timestamp = NaN
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const [key, ...rest] = part.trim().split('=')
    const value = rest.join('=')
    if (key === 't') timestamp = Number(value)
    if (key === 'v1' && value) signatures.push(value)
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) return false
  if (Math.abs(now / 1000 - timestamp) > 300) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
  const left = Buffer.from(expected, 'utf8')
  return signatures.some((signature) => {
    const right = Buffer.from(signature, 'utf8')
    return left.length === right.length && timingSafeEqual(left, right)
  })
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
  if (kind === 'live') return livePaymentsOn() ? null : 'live_key'
  if (kind === 'invalid') return 'invalid_key'
  if (kind === 'missing') return 'not_configured'
  return null
}

function liveRejected(livemode: boolean | undefined, secret: string): boolean {
  const liveKey = stripeKeyKind(secret) === 'live' && livePaymentsOn()
  if (liveKey) return livemode === false
  return livemode === true
}

function checkoutSessionId(id: string | undefined, secret: string): boolean {
  if (!id) return false
  if (stripeKeyKind(secret) === 'live' && livePaymentsOn()) return /^cs_live_[A-Za-z0-9_]+$/.test(id)
  return /^cs_test_[A-Za-z0-9_]+$/.test(id)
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
  card?: { brand?: string; last4?: string; funding?: string; country?: string; wallet?: { type?: string } | null } | null
  us_bank_account?: { last4?: string } | null
} | null | undefined): MethodRead {
  const type = preview?.type ?? ''
  const wallet = preview?.card?.wallet?.type
  const last4 = preview?.card?.last4 && /^\d{4}$/.test(preview.card.last4)
    ? preview.card.last4
    : preview?.us_bank_account?.last4 && /^\d{4}$/.test(preview.us_bank_account.last4)
      ? preview.us_bank_account.last4
      : ''
  const country = preview?.card?.country?.trim().toUpperCase() ?? ''
  if (type === 'us_bank_account') return { method: 'ach', funding: 'non_card', last4, brand: 'US bank account', country: '' }
  if (type === 'klarna') return { method: 'klarna', funding: 'non_card', last4: '', brand: 'Klarna', country: '' }
  if (type === 'affirm') return { method: 'affirm', funding: 'non_card', last4: '', brand: 'Affirm', country: '' }
  if (type === 'cashapp') return { method: 'cash_app', funding: 'non_card', last4: '', brand: 'Cash App Pay', country: '' }
  if (type === 'amazon_pay') {
    const fundingRaw = preview?.card?.funding
    const funding: CardFunding = fundingRaw === 'credit' || fundingRaw === 'debit' || fundingRaw === 'prepaid' ? fundingRaw : 'unknown'
    const amazonLast4 = preview?.card?.last4 && /^\d{4}$/.test(preview.card.last4) ? preview.card.last4 : ''
    return { method: 'amazon_pay', funding, last4: amazonLast4, brand: 'Amazon Pay', country }
  }
  if (type === 'crypto') return { method: 'crypto', funding: 'non_card', last4: '', brand: 'Crypto', country: '' }
  if (type === 'link' && !preview?.card) return { method: 'link', funding: 'non_card', last4: '', brand: 'Link', country: '' }
  const fundingRaw = preview?.card?.funding
  const funding: CardFunding = fundingRaw === 'credit' || fundingRaw === 'debit' || fundingRaw === 'prepaid' ? fundingRaw : 'unknown'
  const method: PayKind = wallet === 'apple_pay' ? 'apple_pay' : wallet === 'google_pay' ? 'google_pay' : wallet === 'link' ? 'link' : 'card'
  const brand = preview?.card?.brand?.slice(0, 20) || (method === 'apple_pay' ? 'Apple Pay' : method === 'google_pay' ? 'Google Pay' : method === 'link' ? 'Link' : 'Card')
  return { method, funding: method === 'link' && funding !== 'credit' ? 'non_card' : funding, last4, brand, country }
}

type StripeApiError = {
  type?: string
  code?: string
  param?: string
  message?: string
}

function logStripeCheckoutError(meta: {
  step: string
  jobId: string
  jobCode?: string
  amountCents?: number
  status?: number
  error?: StripeApiError | null
  fallback?: boolean
}) {
  const safeMessage = meta.error?.message?.replace(/(?:sk|rk|pk|whsec)_(?:live|test)_[A-Za-z0-9_]+/g, '[redacted]') ?? ''
  console.error(JSON.stringify({
    event: 'stripe_checkout_error',
    step: meta.step,
    jobId: meta.jobId,
    jobCode: meta.jobCode || '',
    amountCents: meta.amountCents ?? 0,
    status: meta.status ?? 0,
    stripeType: meta.error?.type ?? '',
    stripeCode: meta.error?.code ?? '',
    stripeParam: meta.error?.param ?? '',
    stripeMessage: safeMessage,
    ...(meta.fallback ? { fallback: true } : {}),
  }))
}

function isPaymentMethodConfigError(status: number, error: StripeApiError | null | undefined): boolean {
  if (status !== 400 || !error) return false
  const param = error.param ?? ''
  const message = error.message ?? ''
  return param.includes('payment_method') || /payment method type/i.test(message)
}

export async function createStripeTestCheckout(
  input: { secret: string; token: string; jobId: string; jobCode?: string; tipCents?: number; lines: { name: string; amountCents: number; description?: string }[]; successUrl: string; cancelUrl: string; surchargeMayApply?: boolean },
  fetchImpl: FetchLike = fetch,
): Promise<CheckoutStart> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  const lines = input.lines.filter((line) => Number.isInteger(line.amountCents) && line.amountCents > 0)
  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0)
  if (lines.length === 0 || amountCents < 50 || amountCents > 99999999) {
    return { ok: false, reason: 'amount', detail: amountCents > 99999999 ? 'over_max' : 'under_min' }
  }
  let customerId = ''
  try {
    const created = await fetchImpl('https://api.stripe.com/v1/customers', {
      method: 'POST',
      headers: authHeaders(input.secret, true),
      body: new URLSearchParams({ description: `EAS one-time ${input.jobCode || input.jobId}` }).toString(),
    })
    const customer = await created.json().catch(() => null) as { id?: string; livemode?: boolean; error?: StripeApiError } | null
    if (!created.ok || !customer?.id?.startsWith('cus_') || liveRejected(customer.livemode, input.secret)) {
      if (!created.ok) {
        logStripeCheckoutError({ step: 'create_customer', jobId: input.jobId, jobCode: input.jobCode, amountCents, status: created.status, error: customer?.error })
      }
      return { ok: false, reason: customer && liveRejected(customer.livemode, input.secret) ? 'live_session' : 'stripe_error' }
    }
    customerId = customer.id
  } catch (err) {
    logStripeCheckoutError({
      step: 'create_customer',
      jobId: input.jobId,
      jobCode: input.jobCode,
      amountCents,
      error: { message: err instanceof Error ? err.message : 'Network error' },
    })
    return { ok: false, reason: 'stripe_error' }
  }
  const baseFields: Record<string, string> = {
    mode: 'payment',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.token,
    'metadata[payToken]': input.token,
    'metadata[jobId]': input.jobId,
    'metadata[job_id]': input.jobId,
    'metadata[eas_ref]': input.jobCode || input.jobId,
    'metadata[tipCents]': String(input.tipCents ?? 0),
    'payment_intent_data[description]': input.jobCode || input.jobId,
    'payment_intent_data[metadata][payToken]': input.token,
    'payment_intent_data[metadata][jobId]': input.jobId,
    'payment_intent_data[metadata][job_id]': input.jobId,
    'payment_intent_data[metadata][eas_ref]': input.jobCode || input.jobId,
    'payment_intent_data[metadata][tipCents]': String(input.tipCents ?? 0),
    integration_identifier: `eas_checkout_${Math.random().toString(36).slice(2, 10).replace(/[^a-z]/g, 'x').padEnd(8, 'x')}`,
    customer: customerId,
    ...ONE_TIME_CHECKOUT_FIELDS,
  }
  if (input.surchargeMayApply) {
    baseFields['payment_intent_data[amount_details][surcharge][enforce_validation]'] = 'enabled'
  }
  lines.forEach((line, index) => {
    baseFields[`line_items[${index}][quantity]`] = '1'
    baseFields[`line_items[${index}][price_data][currency]`] = 'usd'
    baseFields[`line_items[${index}][price_data][unit_amount]`] = String(line.amountCents)
    baseFields[`line_items[${index}][price_data][product_data][name]`] = line.name
    if (line.description) baseFields[`line_items[${index}][price_data][product_data][description]`] = line.description
  })

  const postSession = async (extra: Record<string, string>, fallback = false) => {
    const body = new URLSearchParams({ ...baseFields, ...extra })
    let response: Response
    try {
      response = await fetchImpl(CHECKOUT_URL, {
        method: 'POST',
        headers: authHeaders(input.secret, true),
        body: body.toString(),
      })
    } catch (err) {
      logStripeCheckoutError({
        step: 'create_session',
        jobId: input.jobId,
        jobCode: input.jobCode,
        amountCents,
        fallback,
        error: { message: err instanceof Error ? err.message : 'Network error' },
      })
      return { ok: false as const, status: 0, error: null as StripeApiError | null, payload: null as { id?: string; url?: string; livemode?: boolean } | null }
    }
    const payload = await response.json().catch(() => null) as { id?: string; url?: string; livemode?: boolean; error?: StripeApiError } | null
    if (!response.ok) {
      logStripeCheckoutError({
        step: 'create_session',
        jobId: input.jobId,
        jobCode: input.jobCode,
        amountCents,
        status: response.status,
        fallback,
        error: payload?.error ?? null,
      })
      return { ok: false as const, status: response.status, error: payload?.error ?? null, payload: null }
    }
    return { ok: true as const, status: response.status, error: null, payload }
  }

  // Use Stripe dynamic payment methods with our exclusion list so unactivated or out-of-range BNPL methods never block Checkout.
  const dynamicExtra: Record<string, string> = {}
  EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.forEach((type, index) => {
    dynamicExtra[`excluded_payment_method_types[${index}]`] = type
  })
  let attempt = await postSession(dynamicExtra)
  if (!attempt.ok && isPaymentMethodConfigError(attempt.status, attempt.error)) {
    attempt = await postSession({ 'payment_method_types[0]': 'card' }, true)
  }
  if (!attempt.ok) return { ok: false, reason: 'stripe_error' }
  const payload = attempt.payload
  if (!payload || liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session' }
  if (!checkoutSessionId(payload.id, input.secret) || !payload.url || !stripeCheckoutUrl(payload.url) || !payload.id) {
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
  if (!checkoutSessionId(input.sessionId, input.secret)) return { ok: false, reason: 'mismatch' }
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
  if (!payload || liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session' }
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
      card?: { brand?: string; last4?: string; funding?: string; country?: string; wallet?: { type?: string } | null } | null
      us_bank_account?: { last4?: string } | null
    }
  } | null
  if (!payload || liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session' }
  if (!payload.payment_method_preview) return { ok: false, reason: 'mismatch' }
  return { ok: true, ...methodFromStripe(payload.payment_method_preview) }
}

export async function createStripeTestIntent(
  input: {
    secret: string
    token: string
    jobId: string
    jobCode?: string
    amountCents: number
    surchargeCents: number
    tipCents: number
    balanceCents: number
    surchargeMayApply?: boolean
  },
  fetchImpl: FetchLike = fetch,
): Promise<IntentStart> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!Number.isInteger(input.amountCents) || input.amountCents < 50 || input.amountCents > 99999999) return { ok: false, reason: 'amount' }
  if (!Number.isInteger(input.surchargeCents) || input.surchargeCents < 0) return { ok: false, reason: 'amount' }
  const requested = input.surchargeCents
  const created = await postPaymentIntent(input, requested, fetchImpl)
  if (!created.ok && created.reason === 'live_session') return created
  if (!created.ok && requested > 0 && created.surchargeRejected) {
    const plain = await postPaymentIntent(input, 0, fetchImpl)
    if (!plain.ok) return plain.reason === 'live_session' ? plain : { ok: false, reason: plain.reason }
    const allowed = allowedSurchargeCents(requested, plain.maximumAmount, plain.surchargeStatus)
    if (allowed <= 0) return plainResult(plain, input, 0)
    const updated = await updatePaymentIntentSurcharge(input.secret, plain.id, input.amountCents - requested + allowed, allowed, fetchImpl)
    if (updated.ok) return updated
    const again = await postPaymentIntent({ ...input, amountCents: input.amountCents - requested + allowed }, allowed, fetchImpl)
    if (!again.ok) return plainResult(plain, input, 0)
    return plainResult(again, input, allowed)
  }
  if (!created.ok) return { ok: false, reason: created.reason }
  const allowed = allowedSurchargeCents(requested, created.maximumAmount, created.surchargeStatus)
  if (allowed === requested) return plainResult(created, input, requested)
  const updated = await updatePaymentIntentSurcharge(input.secret, created.id, input.amountCents - requested + allowed, allowed, fetchImpl)
  if (updated.ok) return updated
  const again = await postPaymentIntent({ ...input, amountCents: input.amountCents - requested + allowed }, allowed, fetchImpl)
  if (!again.ok) {
    const plain = await postPaymentIntent(input, 0, fetchImpl)
    if (!plain.ok) return { ok: false, reason: 'stripe_error' }
    return plainResult(plain, input, 0)
  }
  return plainResult(again, input, allowed)
}

type IntentPost =
  | { ok: false; reason: 'live_session' | 'stripe_error'; surchargeRejected: boolean }
  | {
    ok: true
    id: string
    clientSecret: string
    amountCents: number
    status: string
    maximumAmount?: number
    surchargeStatus?: string
  }

function allowedSurchargeCents(requested: number, maximum: number | undefined, status: string | undefined): number {
  if (requested <= 0) return 0
  if (status === 'unavailable' || maximum === 0) return 0
  if (typeof maximum === 'number' && Number.isFinite(maximum)) return Math.max(0, Math.min(requested, Math.floor(maximum)))
  return requested
}

function plainResult(
  created: Extract<IntentPost, { ok: true }>,
  input: { amountCents: number },
  surchargeCents: number,
): IntentStart {
  return {
    ok: true,
    id: created.id,
    clientSecret: created.clientSecret,
    amountCents: created.amountCents || input.amountCents,
    surchargeCents,
    status: created.status,
  }
}

function surchargeRejected(payload: { error?: { message?: string; code?: string; param?: string } } | null): boolean {
  const text = `${payload?.error?.message ?? ''} ${payload?.error?.code ?? ''} ${payload?.error?.param ?? ''}`.toLowerCase()
  return text.includes('surcharge') || text.includes('maximum_amount')
}

async function postPaymentIntent(
  input: {
    secret: string
    token: string
    jobId: string
    jobCode?: string
    amountCents: number
    tipCents: number
    balanceCents: number
    surchargeMayApply?: boolean
  },
  surchargeCents: number,
  fetchImpl: FetchLike,
): Promise<IntentPost> {
  const fields: Record<string, string> = {
    amount: String(input.amountCents),
    currency: 'usd',
    'automatic_payment_methods[enabled]': 'true',
    description: input.jobCode || input.jobId,
    'metadata[payToken]': input.token,
    'metadata[jobId]': input.jobId,
    'metadata[job_id]': input.jobId,
    'metadata[eas_ref]': input.jobCode || input.jobId,
    'metadata[tipCents]': String(input.tipCents),
    'metadata[balanceCents]': String(input.balanceCents),
    'metadata[surchargeCents]': String(surchargeCents),
  }
  // One-time charge. Do not set setup_future_usage, customer, or save a payment method.
  EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES.forEach((type, index) => {
    fields[`excluded_payment_method_types[${index}]`] = type
  })
  if (input.surchargeMayApply || surchargeCents > 0) {
    fields['amount_details[surcharge][enforce_validation]'] = 'enabled'
    if (surchargeCents > 0) fields['amount_details[surcharge][amount]'] = String(surchargeCents)
  }
  let response: Response
  try {
    response = await fetchImpl(INTENT_URL, {
      method: 'POST',
      headers: authHeaders(input.secret, true),
      body: new URLSearchParams(fields).toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error', surchargeRejected: false }
  }
  const payload = await response.json().catch(() => null) as {
    id?: string
    client_secret?: string
    livemode?: boolean
    amount?: number
    status?: string
    amount_details?: { surcharge?: { maximum_amount?: number; status?: string } }
    error?: { message?: string; code?: string; param?: string }
  } | null
  if (payload && liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session', surchargeRejected: false }
  if (!response.ok || !payload?.id?.startsWith('pi_') || !payload.client_secret?.includes('_secret_')) {
    return { ok: false, reason: 'stripe_error', surchargeRejected: surchargeRejected(payload) }
  }
  return {
    ok: true,
    id: payload.id,
    clientSecret: payload.client_secret,
    amountCents: typeof payload.amount === 'number' ? payload.amount : input.amountCents,
    status: payload.status ?? '',
    maximumAmount: payload.amount_details?.surcharge?.maximum_amount,
    surchargeStatus: payload.amount_details?.surcharge?.status,
  }
}

async function updatePaymentIntentSurcharge(
  secret: string,
  paymentIntentId: string,
  amountCents: number,
  surchargeCents: number,
  fetchImpl: FetchLike,
): Promise<IntentStart> {
  const fields: Record<string, string> = {
    amount: String(amountCents),
    'metadata[surchargeCents]': String(surchargeCents),
  }
  fields['amount_details[surcharge][enforce_validation]'] = 'enabled'
  fields['amount_details[surcharge][amount]'] = String(Math.max(0, surchargeCents))
  let response: Response
  try {
    response = await fetchImpl(`${INTENT_URL}/${paymentIntentId}`, {
      method: 'POST',
      headers: authHeaders(secret, true),
      body: new URLSearchParams(fields).toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  const payload = await response.json().catch(() => null) as {
    id?: string
    client_secret?: string
    livemode?: boolean
    amount?: number
    status?: string
  } | null
  if (!payload || liveRejected(payload.livemode, secret)) return { ok: false, reason: payload && liveRejected(payload.livemode, secret) ? 'live_session' : 'stripe_error' }
  if (!response.ok || !payload.id?.startsWith('pi_') || !payload.client_secret?.includes('_secret_')) return { ok: false, reason: 'stripe_error' }
  return {
    ok: true,
    id: payload.id,
    clientSecret: payload.client_secret,
    amountCents: typeof payload.amount === 'number' ? payload.amount : amountCents,
    surchargeCents,
    status: payload.status ?? '',
  }
}

export async function confirmStripeTestIntent(
  input: { secret: string; paymentIntentId: string; confirmationTokenId: string; returnUrl: string; amountCents: number; surchargeCents: number; surchargeMayApply?: boolean },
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
  if (input.surchargeMayApply || input.surchargeCents > 0) {
    fields['amount_details[surcharge][enforce_validation]'] = 'enabled'
    fields['amount_details[surcharge][amount]'] = String(Math.max(0, input.surchargeCents))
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
  return readIntentPayload(await response.json().catch(() => null) as Parameters<typeof readIntentPayload>[0], input.secret)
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
  return readIntentPayload(await response.json().catch(() => null) as Parameters<typeof readIntentPayload>[0], input.secret)
}

function stringMeta(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') out[key] = entry
  }
  return out
}

function cardPresent(details: {
  type?: string
  card?: { brand?: string; last4?: string; funding?: string } | null
  card_present?: { brand?: string; last4?: string; funding?: string } | null
  interac_present?: { brand?: string; last4?: string; funding?: string } | null
} | null | undefined) {
  const card = details?.card_present ?? details?.interac_present ?? details?.card
  return {
    funding: card?.funding ?? '',
    last4: card?.last4 && /^\d{4}$/.test(card.last4) ? card.last4 : '',
    brand: card?.brand?.slice(0, 20) || 'Card',
  }
}

export function tapIdsFromCallback(input: {
  stripeChargeId?: string
  chargeId?: string
  paymentIntentId?: string
}): { chargeId: string; paymentIntentId: string } | null {
  const stripeCharge = input.stripeChargeId?.trim() ?? ''
  const charge = input.chargeId?.trim() ?? ''
  const intent = input.paymentIntentId?.trim() ?? ''
  const chargeId = /^ch_[A-Za-z0-9_]+$/.test(stripeCharge) ? stripeCharge : /^ch_[A-Za-z0-9_]+$/.test(charge) ? charge : ''
  const paymentIntentId = /^pi_[A-Za-z0-9_]+$/.test(intent) ? intent : /^pi_[A-Za-z0-9_]+$/.test(charge) ? charge : ''
  if (!chargeId && !paymentIntentId) return null
  return { chargeId, paymentIntentId }
}

export async function readStripeTapPayment(
  input: { secret: string; chargeId?: string; paymentIntentId?: string },
  fetchImpl: FetchLike = fetch,
): Promise<TapPaymentRead> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  const ids = tapIdsFromCallback({ chargeId: input.chargeId, paymentIntentId: input.paymentIntentId, stripeChargeId: input.chargeId })
  if (!ids) return { ok: false, reason: 'mismatch' }

  async function get(url: string): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetchImpl(url, { headers: authHeaders(input.secret) })
      if (!response.ok) return null
      const payload = await response.json().catch(() => null)
      return payload && typeof payload === 'object' ? payload as Record<string, unknown> : null
    } catch {
      return null
    }
  }

  let charge: Record<string, unknown> | null = null
  let intent: Record<string, unknown> | null = null
  if (ids.chargeId) {
    charge = await get(`${CHARGE_URL}/${ids.chargeId}`)
    if (!charge) return { ok: false, reason: 'stripe_error' }
  }
  const intentFromCharge = typeof charge?.payment_intent === 'string' ? charge.payment_intent : ''
  const intentId = ids.paymentIntentId || (/^pi_[A-Za-z0-9_]+$/.test(intentFromCharge) ? intentFromCharge : '')
  if (intentId) {
    intent = await get(`${INTENT_URL}/${intentId}?expand[]=latest_charge`)
    if (!intent && !charge) return { ok: false, reason: 'stripe_error' }
  }
  if (!charge && intent) {
    const latest = intent.latest_charge
    if (latest && typeof latest === 'object') charge = latest as Record<string, unknown>
    else if (typeof latest === 'string' && /^ch_[A-Za-z0-9_]+$/.test(latest)) {
      charge = await get(`${CHARGE_URL}/${latest}`)
    }
  }
  if (liveRejected(charge?.livemode as boolean | undefined, input.secret) || liveRejected(intent?.livemode as boolean | undefined, input.secret)) return { ok: false, reason: 'live_session' }

  const chargePaid = charge?.status === 'succeeded' && charge?.paid !== false
  const intentPaid = intent?.status === 'succeeded'
  if (!chargePaid && !intentPaid) return { ok: false, reason: 'unpaid' }

  const amountCents = typeof charge?.amount === 'number' ? charge.amount
    : typeof intent?.amount_received === 'number' ? intent.amount_received
      : typeof intent?.amount === 'number' ? intent.amount
        : null
  if (amountCents == null || !Number.isInteger(amountCents)) return { ok: false, reason: 'mismatch' }
  const currency = String(charge?.currency ?? intent?.currency ?? '').toLowerCase()
  const metadata = { ...stringMeta(intent?.metadata), ...stringMeta(charge?.metadata) }
  const details = (charge?.payment_method_details ?? null) as Parameters<typeof cardPresent>[0]
  const card = cardPresent(details)
  const chargeId = typeof charge?.id === 'string' && charge.id.startsWith('ch_') ? charge.id : ids.chargeId
  const paymentIntentId = intentId || (typeof charge?.payment_intent === 'string' ? charge.payment_intent : '')
  const paymentId = paymentIntentId.startsWith('pi_') ? paymentIntentId : chargeId
  if (!paymentId) return { ok: false, reason: 'mismatch' }
  return {
    ok: true,
    paymentId,
    chargeId,
    paymentIntentId,
    amountCents,
    currency,
    metadata,
    funding: card.funding,
    last4: card.last4,
    brand: card.brand,
  }
}

export async function refundStripeAmount(
  input: { secret: string; paymentIntentId?: string; chargeId?: string; amountCents: number },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; id: string } | { ok: false; reason: 'not_configured' | 'live_key' | 'invalid_key' | 'live_session' | 'mismatch' | 'stripe_error' }> {
  const problem = keyProblem(input.secret)
  if (problem) return { ok: false, reason: problem }
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) return { ok: false, reason: 'mismatch' }
  const intent = input.paymentIntentId && /^pi_[A-Za-z0-9_]+$/.test(input.paymentIntentId) ? input.paymentIntentId : ''
  const charge = input.chargeId && /^ch_[A-Za-z0-9_]+$/.test(input.chargeId) ? input.chargeId : ''
  if (!intent && !charge) return { ok: false, reason: 'mismatch' }
  const fields = new URLSearchParams({ amount: String(input.amountCents) })
  if (intent) fields.set('payment_intent', intent)
  else fields.set('charge', charge)
  let response: Response
  try {
    response = await fetchImpl('https://api.stripe.com/v1/refunds', {
      method: 'POST',
      headers: authHeaders(input.secret, true),
      body: fields.toString(),
    })
  } catch {
    return { ok: false, reason: 'stripe_error' }
  }
  if (!response.ok) return { ok: false, reason: 'stripe_error' }
  const payload = await response.json().catch(() => null) as { id?: string; livemode?: boolean; status?: string } | null
  if (!payload || liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session' }
  if (!payload.id?.startsWith('re_')) return { ok: false, reason: 'stripe_error' }
  return { ok: true, id: payload.id }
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
    card?: { brand?: string; last4?: string; funding?: string; country?: string; wallet?: { type?: string } | null } | null
    us_bank_account?: { last4?: string } | null
  } | null
  if (!payload || liveRejected(payload.livemode, input.secret)) return { ok: false, reason: 'live_session' }
  return { ok: true, ...methodFromStripe(payload) }
}

function readIntentPayload(payload: {
  id?: string
  client_secret?: string
  livemode?: boolean
  amount?: number
  status?: string
  metadata?: { payToken?: string; surchargeCents?: string; tipCents?: string }
} | null, secret: string): IntentRead {
  if (!payload || liveRejected(payload.livemode, secret)) return { ok: false, reason: 'live_session' }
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
