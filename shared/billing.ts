import { round2 } from './format.ts'
import {
  INVOICE_NOTE_DRAFT,
  RECEIPT_NOTE_DRAFT,
  SURCHARGE_AVOID_DRAFT,
  SURCHARGE_DISCLOSURE,
  SURCHARGE_LINE,
  SURCHARGE_NONE_DRAFT,
  SURCHARGE_NOTICE_DRAFT,
  SURCHARGE_OTHER_METHOD_DRAFT,
  SURCHARGE_REASON_DRAFT,
  creditConfirmLines,
  invoicePaidLines,
  receiptLines,
  invoiceServicesText,
  invoiceSurchargeText,
  invoiceTotalText,
  receiptSubtotalText,
  receiptSurchargeText,
  receiptTotalText,
  surchargeAmountText,
  surchargeConfirmText,
  surchargeNoneText,
  surchargeNoticeText,
  surchargePayButtonText,
  surchargeReceiptLabel,
  surchargeTotalText,
} from './surchargeCopy.ts'

export {
  INVOICE_NOTE_DRAFT,
  RECEIPT_NOTE_DRAFT,
  SURCHARGE_AVOID_DRAFT,
  SURCHARGE_DISCLOSURE,
  SURCHARGE_LINE,
  SURCHARGE_NONE_DRAFT,
  SURCHARGE_NOTICE_DRAFT,
  SURCHARGE_OTHER_METHOD_DRAFT,
  SURCHARGE_REASON_DRAFT,
  creditConfirmLines,
  invoicePaidLines,
  receiptLines,
  invoiceServicesText,
  invoiceSurchargeText,
  invoiceTotalText,
  receiptSubtotalText,
  receiptSurchargeText,
  receiptTotalText,
  surchargeAmountText,
  surchargeConfirmText,
  surchargeNoneText,
  surchargeNoticeText,
  surchargePayButtonText,
  surchargeReceiptLabel,
  surchargeTotalText,
}

export const SURCHARGE_CAP_PERCENT = 3
export const DEFAULT_ONLINE_CARD_FEE_PERCENT = 2.9
export const DEFAULT_ONLINE_CARD_FEE_FIXED = 0.3
export const DEFAULT_TAP_CARD_FEE_PERCENT = 2.7
export const DEFAULT_TAP_CARD_FEE_FIXED = 0.15
export const DEFAULT_TAP_APP_FEE_PERCENT = 0
export const DEFAULT_PAY_OVER_TIME_MINIMUM = 500
export const DEFAULT_SURCHARGE_START_DATE = '2027-01-26'

export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown'
export type SurchargeChannel = 'online' | 'tap'

export type SurchargePlan = {
  enabled: boolean
  wallets: boolean
  disclosureApproved: boolean
  disclosureVisible: boolean
  onlinePercent: number
  onlineFixed: number
  tapPercent: number
  tapFixed: number
  tapAppPercent: number
  capPercent: number
}

export const WALLET_SURCHARGE_METHODS = ['apple_pay', 'google_pay', 'amazon_pay'] as const

export function surchargeWalletsEnabled(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): boolean {
  const raw = env.SURCHARGE_WALLETS?.trim().toLowerCase() ?? ''
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false
  return true
}

export function floorToCent(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return Math.floor(amount * 100 + 1e-8) / 100
}

function envNumber(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

export function surchargeStartDate(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): string {
  const raw = env.SURCHARGE_START_DATE?.trim() ?? ''
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : DEFAULT_SURCHARGE_START_DATE
}

export function surchargeToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function surchargeEnabled(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env, now = new Date()): boolean {
  const raw = env.SURCHARGE_ENABLED?.trim().toLowerCase() ?? ''
  if (!(raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on')) return false
  return surchargeToday(now) >= surchargeStartDate(env)
}

export function disclosureApproved(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): boolean {
  const raw = env.DISCLOSURE_APPROVED?.trim().toLowerCase() ?? ''
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

export function disclosureVisible(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env, now = new Date()): boolean {
  return surchargeEnabled(env, now) && disclosureApproved(env)
}

export function surchargePlanFromEnv(env: NodeJS.ProcessEnv = typeof process === 'undefined' ? {} : process.env): SurchargePlan {
  const enabled = surchargeEnabled(env)
  const approved = disclosureApproved(env)
  return {
    enabled,
    wallets: surchargeWalletsEnabled(env),
    disclosureApproved: approved,
    disclosureVisible: enabled && approved,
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
    return floorToCent(balance * (plan.tapPercent / 100) + plan.tapFixed + balance * (plan.tapAppPercent / 100))
  }
  return floorToCent(balance * (DEFAULT_ONLINE_CARD_FEE_PERCENT / 100) + DEFAULT_ONLINE_CARD_FEE_FIXED)
}

export function creditSurchargeAmount(balance: number, channel: SurchargeChannel, plan: SurchargePlan): number {
  if (!plan.enabled || balance <= 0 || channel === 'tap') return 0
  const cap = balance * (SURCHARGE_CAP_PERCENT / 100)
  const cost = balance * (DEFAULT_ONLINE_CARD_FEE_PERCENT / 100) + DEFAULT_ONLINE_CARD_FEE_FIXED
  return floorToCent(Math.min(cap, cost))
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
  country?: string,
): number {
  if (funding !== 'credit') return 0
  if (country && country.toUpperCase() !== 'US') return 0
  return creditSurchargeAmount(balance, channel, plan)
}

export function surchargeAppliesToMethod(method: string, plan: SurchargePlan): boolean {
  if (method === 'affirm' || method === 'klarna' || method === 'zelle' || method === 'cash' || method === 'tap_to_pay') return false
  if ((WALLET_SURCHARGE_METHODS as readonly string[]).includes(method)) return plan.wallets
  return method === 'card' || method === 'link'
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
