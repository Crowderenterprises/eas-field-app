import { round2 } from './format.ts'

export const DEFAULT_CARD_SURCHARGE_PERCENT = 3
export const MAX_CARD_SURCHARGE_PERCENT = 3
export const DEFAULT_PAY_OVER_TIME_MINIMUM = 500

export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown'

export function clampSurchargePercent(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  if (value > MAX_CARD_SURCHARGE_PERCENT) return MAX_CARD_SURCHARGE_PERCENT
  return round2(value)
}

export function surchargePercentFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CARD_SURCHARGE_PERCENT
  if (raw == null || raw.trim() === '') return DEFAULT_CARD_SURCHARGE_PERCENT
  return clampSurchargePercent(Number(raw))
}

export function cardSurchargeAmount(balance: number, percent: number): number {
  if (balance <= 0 || percent <= 0) return 0
  return round2(balance * (percent / 100))
}

export function cardChargeTotal(balance: number, tip: number, percent: number): { surcharge: number; total: number } {
  const surcharge = cardSurchargeAmount(balance, percent)
  return { surcharge, total: round2(balance + surcharge + tip) }
}

export function surchargeForFunding(balance: number, percent: number, funding: CardFunding | 'non_card'): number {
  if (funding !== 'credit') return 0
  return cardSurchargeAmount(balance, clampSurchargePercent(percent))
}

export function payOverTimeMinimum(value: unknown): number {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) return DEFAULT_PAY_OVER_TIME_MINIMUM
  return round2(amount)
}

export function payOverTimeAvailable(amount: number, minimum: unknown): boolean {
  return amount >= payOverTimeMinimum(minimum)
}
