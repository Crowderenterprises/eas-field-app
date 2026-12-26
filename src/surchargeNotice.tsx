import {
  INVOICE_NOTE_DRAFT,
  RECEIPT_NOTE_DRAFT,
  SURCHARGE_AVOID_DRAFT,
  SURCHARGE_NOTICE_DRAFT,
  SURCHARGE_OTHER_METHOD_DRAFT,
  SURCHARGE_REASON_DRAFT,
  invoiceServicesText,
  invoiceSurchargeText,
  invoiceTotalText,
  receiptSubtotalText,
  receiptSurchargeText,
  receiptTotalText,
  surchargeAmountText,
  surchargeNoneText,
  surchargePayButtonText,
  surchargeTotalText,
} from '../shared/billing.ts'
import { money } from '../shared/format.ts'

export function SurchargeNotice({ visible }: { visible?: boolean }) {
  if (!visible) return null
  return <p className="small" data-testid="surcharge-disclosure">{SURCHARGE_NOTICE_DRAFT}</p>
}

export function InvoiceNote({ visible }: { visible?: boolean }) {
  if (!visible) return null
  return <p className="small" data-testid="invoice-surcharge-note">{INVOICE_NOTE_DRAFT}</p>
}

export function CreditSurchargeConfirm({
  visible,
  surcharge,
  amount,
  total,
  funding,
  country,
  pending,
  onPay,
  onOther,
}: {
  visible?: boolean
  surcharge: number
  amount: number
  total: number
  funding?: string | null
  country?: string
  pending?: boolean
  onPay: () => void
  onOther: () => void
}) {
  const noFee = funding === 'debit' || funding === 'prepaid' || Boolean(country && country !== 'US')
  if (visible && surcharge > 0 && funding === 'credit' && !noFee) {
    return (
      <section className="card stack" data-testid="card-surcharge">
        <p>{surchargeAmountText(surcharge)}</p>
        <p>{SURCHARGE_REASON_DRAFT}</p>
        <p>{surchargeTotalText(total)}</p>
        <p>{SURCHARGE_AVOID_DRAFT}</p>
        <button className="btn" type="button" data-testid="surcharge-pay" disabled={pending} onClick={onPay}>{surchargePayButtonText(total)}</button>
        <button className="btn secondary" type="button" data-testid="surcharge-other" disabled={pending} onClick={onOther}>{SURCHARGE_OTHER_METHOD_DRAFT}</button>
      </section>
    )
  }
  if (visible && noFee) {
    return (
      <section className="card stack" data-testid="card-no-surcharge">
        <p>{surchargeNoneText(amount)}</p>
        <button className="btn" type="button" disabled={pending} onClick={onPay}>Pay {money(total)}</button>
        <button className="btn secondary" type="button" disabled={pending} onClick={onOther}>{SURCHARGE_OTHER_METHOD_DRAFT}</button>
      </section>
    )
  }
  return (
    <button className="btn" type="button" disabled={pending} onClick={onPay}>Pay {money(total)}</button>
  )
}

export function InvoicePaidLines({
  visible,
  amount,
  surcharge,
  total,
}: {
  visible?: boolean
  amount: number
  surcharge: number
  total: number
}) {
  if (!visible || surcharge <= 0) return null
  return (
    <div className="stack" data-testid="invoice-surcharge">
      <p>{invoiceServicesText(amount)}</p>
      <p>{invoiceSurchargeText(surcharge)}</p>
      <p>{invoiceTotalText(total)}</p>
    </div>
  )
}

export function ReceiptSurchargeLines({
  visible,
  amount,
  surcharge,
  total,
}: {
  visible?: boolean
  amount: number
  surcharge: number
  total: number
}) {
  if (!visible || surcharge <= 0) return null
  return (
    <div className="stack" data-testid="receipt-surcharge">
      <p>{receiptSubtotalText(amount)}</p>
      <p>{receiptSurchargeText(surcharge)}</p>
      <p>{receiptTotalText(total)}</p>
      <p className="small">{RECEIPT_NOTE_DRAFT}</p>
    </div>
  )
}
