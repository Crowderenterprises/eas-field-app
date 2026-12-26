import { creditSurchargeAmount, type SurchargePlan } from './billing.ts'
import { round2 } from './format.ts'
import { tapReference } from './tapPay.ts'

export const PAYMENT_APP_STORE = 'https://apps.apple.com/us/app/payment-for-stripe/id953273985'
export const PAYMENT_PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.nudge.payment'

export type TapCardChoice = 'credit' | 'debit' | 'prepaid' | 'unknown'

export function tapLaunchTotals(balance: number, tip: number, cardChoice: TapCardChoice, plan: SurchargePlan) {
  const fee = cardChoice === 'credit' ? creditSurchargeAmount(balance, 'tap', plan) : 0
  const safeTip = round2(Math.max(0, tip))
  const total = round2(balance + fee + safeTip)
  return {
    fee,
    tip: safeTip,
    total,
    amountCents: Math.round(total * 100),
    feeCents: Math.round(fee * 100),
    tipCents: Math.round(safeTip * 100),
  }
}

export function tapLaunchDescription(service: string, jobId: string): string {
  const clean = service.replace(/\s+/g, ' ').trim() || 'Service'
  return `Express Air Solutions - ${clean} - ${tapReference(jobId)}`
}

export function buildPaymentForStripeLink(input: {
  amountCents: number
  description: string
  metadata: Record<string, string>
  callback: string
}): string {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error('Tap to Pay amount needs to be a positive number of cents.')
  }
  const parts = [
    ['amount', String(input.amountCents)],
    ['currency', 'usd'],
    ['description', input.description],
    ['metadata', JSON.stringify(input.metadata)],
    ['autoprocess', 'true'],
    ['auto_return', 'true'],
    ['callback', input.callback],
  ]
  return `payment://new?${parts.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`
}

export function tapCallbackUrl(baseUrl: string, jobId: string, nonce: string): string {
  const url = new URL('/tap/return', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  url.searchParams.set('job', jobId)
  url.searchParams.set('nonce', nonce)
  return url.toString()
}
