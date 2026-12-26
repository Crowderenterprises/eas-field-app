import { round2 } from './format.ts'

export const SURCHARGE_CAP_PERCENT = 3
export const DEFAULT_ONLINE_CARD_FEE_PERCENT = 2.9
export const DEFAULT_ONLINE_CARD_FEE_FIXED = 0.3
export const DEFAULT_TAP_CARD_FEE_PERCENT = 2.7
export const DEFAULT_TAP_CARD_FEE_FIXED = 0.15
export const DEFAULT_TAP_APP_FEE_PERCENT = 0
export const DEFAULT_PAY_OVER_TIME_MINIMUM = 500

export const SURCHARGE_DISCLOSURE = 'A surcharge of up to 3% is added to credit card payments. This is not greater than our cost of accepting credit cards. No surcharge applies to debit cards, cash, Zelle, or financing.'

export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown'
export type SurchargeChannel = 'online' | 'tap'

export type SurchargePlan = {
  enabled: boolean
  onlinePercent: number
  onlineFixed: number
  tapPercent: number
  tapFixed: number
  tapAppPercent: number
  capPercent: number
}

function envNumber(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

export function surchargeEnabled(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): boolean {
  const raw = env.SURCHARGE_ENABLED?.trim().toLowerCase() ?? ''
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

export function surchargePlanFromEnv(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): SurchargePlan {
  return {
    enabled: surchargeEnabled(env),
    onlinePercent: envNumber(env.ONLINE_CARD_FEE_PERCENT, DEFAULT_ONLINE_CARD_FEE_PERCENT),
    onlineFixed: envNumber(env.ONLINE_CARD_FEE_FIXED, DEFAULT_ONLINE_CARD_FEE_FIXED),
    tapPercent: envNumber(env.TAP_CARD_FEE_PERCENT, DEFAULT_TAP_CARD_FEE_PERCENT),
    tapFixed: envNumber(env.TAP_CARD_FEE_FIXED, DEFAULT_TAP_CARD_FEE_FIXED),
    tapAppPercent: envNumber(env.TAP_APP_FEE_PERCENT, DEFAULT_TAP_APP_FEE_PERCENT),
    capPercent: SURCHARGE_CAP_PERCENT,
  }
}

export function processingCost(balance: number, channel: SurchargeChannel, plan: SurchargePlan): number {
  if (balance <= 0) return 0
  if (channel === 'tap') {
    return round2(balance * (plan.tapPercent / 100) + plan.tapFixed + balance * (plan.tapAppPercent / 100))
  }
  return round2(balance * (plan.onlinePercent / 100) + plan.onlineFixed)
}

export function creditSurchargeAmount(balance: number, channel: SurchargeChannel, plan: SurchargePlan): number {
  if (!plan.enabled || balance <= 0) return 0
  const cost = processingCost(balance, channel, plan)
  const cap = round2(balance * (plan.capPercent / 100))
  return Math.min(cost, cap)
}

export function effectiveSurchargePercent(balance: number, surcharge: number): number {
  if (balance <= 0 || surcharge <= 0) return 0
  return round2((surcharge / balance) * 100)
}

export function surchargeForFunding(
  balance: number,
  funding: CardFunding | 'non_card',
  channel: SurchargeChannel,
  plan: SurchargePlan,
): number {
  if (funding !== 'credit') return 0
  return creditSurchargeAmount(balance, channel, plan)
}

export function surchargeConfirmText(amount: number, percent: number): string {
  return `Credit card surcharge: $${amount.toFixed(2)} (${percent}%). You can avoid this by paying with debit, cash, or Zelle.`
}

export function surchargeReceiptLabel(percent: number, amount: number): string {
  return `Credit card surcharge ${percent}%: $${amount.toFixed(2)}`
}

export function proportionalSurchargeRefund(surcharge: number, originalTotal: number, refundAmount: number): number {
  if (surcharge <= 0 || originalTotal <= 0 || refundAmount <= 0) return 0
  const portion = Math.min(refundAmount, originalTotal) / originalTotal
  return round2(surcharge * portion)
}

export function payOverTimeMinimum(value: unknown): number {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) return DEFAULT_PAY_OVER_TIME_MINIMUM
  return round2(amount)
}

export function payOverTimeAvailable(amount: number, minimum: unknown): boolean {
  return amount >= payOverTimeMinimum(minimum)
}

/** @deprecated Use creditSurchargeAmount. Kept so older imports fail loudly if a flat percent is still passed by mistake. */
export function cardSurchargeAmount(balance: number, channel: SurchargeChannel, plan: SurchargePlan): number {
  return creditSurchargeAmount(balance, channel, plan)
}

export function clampSurchargePercent(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  if (value > SURCHARGE_CAP_PERCENT) return SURCHARGE_CAP_PERCENT
  return round2(value)
}
