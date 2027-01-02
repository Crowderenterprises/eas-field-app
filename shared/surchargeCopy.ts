/** DRAFT customer-facing surcharge wording. Every string in this file is DRAFT. */

function moneyText(amount: number): string {
  return amount.toFixed(2)
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\[(SURCHARGE|TOTAL|AMOUNT)\]/g, (match, key: string) => values[key] ?? match)
}

/** DRAFT. Pay-page notice, shown before card details are entered. */
export const SURCHARGE_NOTICE_DRAFT = 'Credit card payments made through our online payment page, including credit cards used through Apple Pay, Google Pay or Amazon Pay, include a surcharge of up to 3%, which is not more than our cost of acceptance. Debit cards, cash, Zelle, Klarna and Affirm have no fee. Card payments made in person have no surcharge.'

/** DRAFT. */
export const SURCHARGE_AMOUNT_DRAFT = 'Credit card surcharge: $[SURCHARGE]'

/** DRAFT. */
export const SURCHARGE_REASON_DRAFT = 'This amount is added because you chose to pay by credit card (including a credit card in Apple Pay, Google Pay or Amazon Pay). It is not more than our cost of accepting your card.'

/** DRAFT. */
export const SURCHARGE_TOTAL_DRAFT = 'Total with surcharge: $[TOTAL]'

/** DRAFT. */
export const SURCHARGE_AVOID_DRAFT = 'To pay without this fee, use a debit card, cash, or Zelle.'

/** DRAFT. */
export const SURCHARGE_PAY_BUTTON_DRAFT = 'Pay $[TOTAL]'

/** DRAFT. */
export const SURCHARGE_OTHER_METHOD_DRAFT = 'Choose another payment method'

/** DRAFT. Debit, prepaid, or non-US cards. */
export const SURCHARGE_NONE_DRAFT = 'No surcharge applies to this card. Total: $[AMOUNT]'

/** DRAFT. */
export const RECEIPT_SUBTOTAL_DRAFT = 'Subtotal: $[AMOUNT]'

/** DRAFT. */
export const RECEIPT_SURCHARGE_DRAFT = 'Credit card surcharge (online credit card payment): $[SURCHARGE]'

/** DRAFT. */
export const RECEIPT_TOTAL_DRAFT = 'Total paid: $[TOTAL]'

/** DRAFT. */
export const RECEIPT_NOTE_DRAFT = 'The surcharge was added because you paid by credit card online. It is not more than our cost of acceptance. If this payment is refunded, the surcharge is refunded in the same proportion.'

/** DRAFT. */
export const INVOICE_SERVICES_DRAFT = 'Services: $[AMOUNT]'

/** DRAFT. */
export const INVOICE_SURCHARGE_DRAFT = 'Credit card surcharge (online credit card payment): $[SURCHARGE]'

/** DRAFT. */
export const INVOICE_TOTAL_DRAFT = 'Total paid: $[TOTAL]'

/** DRAFT. Invoice note before payment. */
export const INVOICE_NOTE_DRAFT = 'Online credit card payments (including credit cards used through Apple Pay, Google Pay or Amazon Pay) include a surcharge of up to 3%, which is not more than our cost of acceptance. The exact amount is shown before you pay. Debit cards, cash and Zelle have no fee. Questions: (470) 470-4078 or support@expressairsolutions.com.'

/** DRAFT alias used by older imports. Same text as the pay-page notice. */
export const SURCHARGE_DISCLOSURE = SURCHARGE_NOTICE_DRAFT

/** DRAFT. */
export const SURCHARGE_LINE = 'Credit card surcharge'

/** DRAFT. Kept so older confirm helpers still resolve to the approved draft reason. */
export const SURCHARGE_CONFIRM_TEMPLATE = SURCHARGE_REASON_DRAFT

export function surchargeNoticeText(): string {
  return SURCHARGE_NOTICE_DRAFT
}

export function surchargeAmountText(surcharge: number): string {
  return fill(SURCHARGE_AMOUNT_DRAFT, { SURCHARGE: moneyText(surcharge) })
}

export function surchargeTotalText(total: number): string {
  return fill(SURCHARGE_TOTAL_DRAFT, { TOTAL: moneyText(total) })
}

export function surchargePayButtonText(total: number): string {
  return fill(SURCHARGE_PAY_BUTTON_DRAFT, { TOTAL: moneyText(total) })
}

export function surchargeNoneText(amount: number): string {
  return fill(SURCHARGE_NONE_DRAFT, { AMOUNT: moneyText(amount) })
}

export function receiptSubtotalText(amount: number): string {
  return fill(RECEIPT_SUBTOTAL_DRAFT, { AMOUNT: moneyText(amount) })
}

export function receiptSurchargeText(surcharge: number): string {
  return fill(RECEIPT_SURCHARGE_DRAFT, { SURCHARGE: moneyText(surcharge) })
}

export function receiptTotalText(total: number): string {
  return fill(RECEIPT_TOTAL_DRAFT, { TOTAL: moneyText(total) })
}

export function invoiceServicesText(amount: number): string {
  return fill(INVOICE_SERVICES_DRAFT, { AMOUNT: moneyText(amount) })
}

export function invoiceSurchargeText(surcharge: number): string {
  return fill(INVOICE_SURCHARGE_DRAFT, { SURCHARGE: moneyText(surcharge) })
}

export function invoiceTotalText(total: number): string {
  return fill(INVOICE_TOTAL_DRAFT, { TOTAL: moneyText(total) })
}

export function surchargeConfirmText(_amount: number, _percent = 0): string {
  return SURCHARGE_REASON_DRAFT
}

export function surchargeReceiptLabel(_percent = 0, surcharge = 0): string {
  return receiptSurchargeText(surcharge)
}

export function creditConfirmLines(surcharge: number, total: number): string[] {
  return [
    surchargeAmountText(surcharge),
    SURCHARGE_REASON_DRAFT,
    surchargeTotalText(total),
    SURCHARGE_AVOID_DRAFT,
  ]
}

export function receiptLines(amount: number, surcharge: number, total: number): string[] {
  return [
    receiptSubtotalText(amount),
    receiptSurchargeText(surcharge),
    receiptTotalText(total),
    RECEIPT_NOTE_DRAFT,
  ]
}

export function invoicePaidLines(amount: number, surcharge: number, total: number): string[] {
  return [
    invoiceServicesText(amount),
    invoiceSurchargeText(surcharge),
    invoiceTotalText(total),
  ]
}
