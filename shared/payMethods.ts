export const STRIPE_PAYMENT_METHOD_ORDER = ['card', 'apple_pay', 'google_pay', 'affirm', 'klarna', 'amazon_pay'] as const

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

/** ACH, crypto, and Cash App Pay stay off the pay page. Link is hidden with the wallet options, because Elements rejects `link` here. */
export const EXCLUDED_STRIPE_PAYMENT_METHOD_TYPES = ['us_bank_account', 'crypto', 'cashapp'] as const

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
