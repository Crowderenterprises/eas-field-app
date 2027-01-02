import { AFFIRM_MAXIMUM, AFFIRM_MINIMUM, KLARNA_MAXIMUM, KLARNA_MINIMUM } from './payTip.ts'

export const STRIPE_PAYMENT_METHOD_ORDER = ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay'] as const

/** Hosted Checkout allowlist by US amount eligibility. Klarna and Affirm drop out outside their US min/max limits. */
export function checkoutPaymentMethodTypes(amountCents: number): string[] {
  const dollars = amountCents / 100
  const types = ['card']
  if (dollars + 0.001 >= KLARNA_MINIMUM && dollars - 0.001 <= KLARNA_MAXIMUM) types.push('klarna')
  if (dollars + 0.001 >= AFFIRM_MINIMUM && dollars - 0.001 <= AFFIRM_MAXIMUM) types.push('affirm')
  types.push('amazon_pay')
  return types
}

/** Values Stripe accepts in Elements, PaymentIntent, and Checkout Session excluded payment method lists. Link, Apple Pay, and Google Pay are wallets and cannot go here. */
export const ELEMENTS_EXCLUDED_PAYMENT_METHOD_TYPES = [
  'acss_debit',
  'affirm',
  'afterpay_clearpay',
  'alipay',
  'alma',
  'amazon_pay',
  'au_becs_debit',
  'bacs_debit',
  'bancontact',
  'billie',
  'blik',
  'boleto',
  'card',
  'cashapp',
  'crypto',
  'customer_balance',
  'eps',
  'fpx',
  'giropay',
  'grabpay',
  'ideal',
  'kakao_pay',
  'klarna',
  'konbini',
  'kr_card',
  'mb_way',
  'mobilepay',
  'multibanco',
  'naver_pay',
  'nz_bank_account',
  'oxxo',
  'p24',
  'pay_by_bank',
  'payco',
  'paynow',
  'paypal',
  'payto',
  'pix',
  'promptpay',
  'revolut_pay',
  'samsung_pay',
  'satispay',
  'sepa_debit',
  'sofort',
  'swish',
  'twint',
  'us_bank_account',
  'wechat_pay',
  'zip',
] as const

/** Card stays on. Apple Pay and Google Pay ride on card. Affirm, Klarna, and Amazon Pay stay on. Everything else Stripe lets us exclude is turned off, including WeChat Pay. Link is hidden with the wallet options, because Elements rejects `link` here. */
const ALLOWED_EXCLUDABLE_STRIPE_METHODS = new Set(['card', 'affirm', 'klarna', 'amazon_pay'])

export const EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES = ELEMENTS_EXCLUDED_PAYMENT_METHOD_TYPES.filter(
  (type) => !ALLOWED_EXCLUDABLE_STRIPE_METHODS.has(type),
)

export const DROPPED_PAY_METHODS = ['ach', 'crypto', 'cash_app', 'link'] as const

/** Every customer payment is one-time. These fields keep Stripe from offering to save a card. */
export const ONE_TIME_CHECKOUT_FIELDS = {
  'saved_payment_method_options[payment_method_save]': 'disabled',
  'wallet_options[link][display]': 'never',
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

/** Customer pay-page footer. A live publishable key uses live wording. */
export function payPageFooter(input: { mode?: string; publishableKey?: string }): string {
  const key = input.publishableKey ?? ''
  const live = input.mode === 'stripe_live' || key.startsWith('pk_live_')
  if (live) {
    return 'Card, Apple Pay, Google Pay, Affirm, Klarna, and Amazon Pay are offered in that order. Each payment is one-time. The card is not saved. Checks are not accepted.'
  }
  if (input.mode === 'stripe_test' || key.startsWith('pk_test_')) {
    return 'Stripe test mode. Card, Apple Pay, Google Pay, Affirm, Klarna, and Amazon Pay are offered in that order. Each payment is one-time. The card is not saved. A live card is not charged. Checks are not accepted.'
  }
  return 'These are test buttons until a Stripe test key is connected. Use 4242 4242 4242 4242 for a successful test. A number starting with 4000 declines. The full number is not saved. Checks are not accepted.'
}
