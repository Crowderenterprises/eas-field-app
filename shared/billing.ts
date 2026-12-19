import { round2 } from './format.ts'

export const DEFAULT_CARD_SURCHARGE_PERCENT = 3

export function clampSurchargePercent(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0
  if (value > 100) return 100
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
