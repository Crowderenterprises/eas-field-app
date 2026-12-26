export const STRIPE_PAYMENT_METHOD_ORDER = ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay', 'link'] as const

export const EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES = ['us_bank_account', 'crypto', 'cashapp'] as const

export const DROPPED_PAY_METHODS = ['ach', 'crypto', 'cash_app'] as const

export function isDroppedPayMethod(method: string): boolean {
  return (DROPPED_PAY_METHODS as readonly string[]).includes(method)
}
