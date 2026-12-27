import { round2 } from './format.ts'

export const TIP_PERCENTS = [0, 10, 15, 20] as const

/** Klarna US pay-later range on Stripe Checkout ($35 minimum for pay-later copy; $4,000 US maximum). */
export const KLARNA_MINIMUM = 35
export const KLARNA_MAXIMUM = 4000

/** Affirm US range on Stripe Checkout ($50 minimum; $30,000 US maximum). */
export const AFFIRM_MINIMUM = 50
export const AFFIRM_MAXIMUM = 30000

export function tipPercentOf(value: unknown): number {
  if (value == null || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  if (!TIP_PERCENTS.includes(n as (typeof TIP_PERCENTS)[number])) {
    throw new Error('Choose no tip, 10%, 15%, or 20%.')
  }
  return n
}

/** Tip is a percent of the services balance. Surcharge and tax are not in that base. */
export function tipFromPercent(servicesBalance: number, percent: number): number {
  return round2(Math.max(0, servicesBalance) * (percent / 100))
}

export function payOverTimeCopy(total: number): string {
  const affirm = total + 0.001 >= AFFIRM_MINIMUM && total - 0.001 <= AFFIRM_MAXIMUM
  const klarna = total + 0.001 >= KLARNA_MINIMUM && total - 0.001 <= KLARNA_MAXIMUM
  if (affirm && klarna) return 'Pay over time with Affirm or Klarna.'
  if (affirm) return 'Pay over time with Affirm.'
  if (klarna) return 'Pay over time with Klarna.'
  return ''
}
