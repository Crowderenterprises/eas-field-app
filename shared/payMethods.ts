export const STRIPE_PAYMENT_METHOD_ORDER = ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay'] as const

export const EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES = ['us_bank_account', 'crypto', 'cashapp', 'link'] as const

export const DROPPED_PAY_METHODS = ['ach', 'crypto', 'cash_app', 'link'] as const

/** Every customer payment is one-time. These fields keep Stripe from offering to save a card. */
export const ONE_TIME_CHECKOUT_FIELDS = {
  'saved_payment_method_options[payment_method_save]': 'disabled',
} as const

export const PAYMENT_ELEMENT_OPTIONS = {
  paymentMethodOrder: [...STRIPE_PAYMENT_METHOD_ORDER],
  wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' },
  terms: { card: 'never' },
} as const

export const EXPRESS_CHECKOUT_WALLETS = {
  applePay: 'always',
  googlePay: 'always',
  link: 'never',
  paypal: 'never',
  amazonPay: 'never',
  klarna: 'never',
} as const

export function isDroppedPayMethod(method: string): boolean {
  return (DROPPED_PAY_METHODS as readonly string[]).includes(method)
}
