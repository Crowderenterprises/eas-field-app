import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { money } from '../shared/format.ts'
import { lineAmount } from '../shared/selectors.ts'
import { api } from './api.ts'
import { InvoiceNote, InvoicePaidLines, ReceiptSurchargeLines } from './surchargeNotice.tsx'
import { Logo, usePage } from './ui.tsx'

export type InvoiceView = {
  id: string
  number: string
  jobCode?: string
  customerName: string
  lines: { name: string; price: number; description?: string }[]
  originalLines?: { name: string; price: number; description?: string }[]
  changeOrders?: { number: number; status: string; added: { name: string; price: number; detail?: string }[]; removed: { name: string; price: number; detail?: string }[]; changed: { name: string; detail: string }[]; newTotal: number }[]
  paymentsReceived?: { amount: number; method: string; createdAt: string; reference: string }[]
  balance: number
  surcharge: number
  surchargePercent: number
  tip: number
  total: number
  methodLabel: string
  last4: string
  signatureName: string
  signatureDataUrl: string
  signedAt: string | null
  estimateNumber?: string
  changeOrderSignatures?: { number: number; name: string; signedAt: string | null; signatureDataUrl: string }[]
  delivery: 'would_send' | 'suppressed'
  preview: string
  createdAt: string
  photos: { id: string; kind: string; label: string; dataUrl: string }[]
  phone: string
  email: string
  business: string
  legalName: string
  reviewUrl?: string
  showReview?: boolean
  disclosureVisible?: boolean
  paid?: boolean
}

export function InvoiceDocument({ invoice, asReceipt = false }: { invoice: InvoiceView; asReceipt?: boolean }) {
  return (
    <article className="receipt invoice-sheet" data-testid="invoice-sheet">
      <p className="tiny">Invoice {invoice.number}</p>
      {invoice.jobCode ? <p className="tiny" data-testid="invoice-job-code">Job {invoice.jobCode}</p> : null}
      <Logo small />
      <strong>{invoice.business}</strong>
      <p className="muted">{invoice.legalName}</p>
      <p>{invoice.customerName}</p>
      <p className="tiny">Original items</p>
      {(invoice.originalLines?.length ? invoice.originalLines : invoice.lines).map((line) => (
        <div key={`orig-${line.name}`}>
          <div className="between">
            <span>{line.name}</span>
            <span className="money">{money(lineAmount(line))}</span>
          </div>
          {line.description ? <p className="small muted keep-lines">{line.description}</p> : null}
        </div>
      ))}
      {(invoice.changeOrders ?? []).map((order) => (
        <div className="stack" key={order.number}>
          <p className="tiny">Change order CO{order.number} · {order.status}</p>
          {order.added.map((row) => (
            <div key={`add-${order.number}-${row.name}`}>
              <div className="between"><span>Added {row.name}</span><span className="money">{money(row.price)}</span></div>
              {row.detail ? <p className="small muted keep-lines">{row.detail}</p> : null}
            </div>
          ))}
          {order.removed.map((row) => (
            <div key={`rem-${order.number}-${row.name}`}>
              <div className="between"><span>Removed {row.name}</span><span className="money">{money(row.price)}</span></div>
              {row.detail ? <p className="small muted keep-lines">{row.detail}</p> : null}
            </div>
          ))}
          {order.changed.map((row) => <p className="small keep-lines" key={`chg-${order.number}-${row.name}`}>Changed {row.name}: {row.detail}</p>)}
          <div className="between"><span>New total</span><span className="money">{money(order.newTotal)}</span></div>
        </div>
      ))}
      {(invoice.paymentsReceived ?? []).map((payment) => (
        <div className="between" key={payment.reference}>
          <span>Payment received · {payment.method}</span>
          <span className="money">{money(payment.amount)}</span>
        </div>
      ))}
      {!invoice.paid && <InvoiceNote visible={invoice.disclosureVisible} />}
      {invoice.disclosureVisible && invoice.paid && invoice.surcharge > 0 ? (
        asReceipt
          ? <ReceiptSurchargeLines visible amount={invoice.balance} surcharge={invoice.surcharge} total={invoice.total} />
          : <InvoicePaidLines visible amount={invoice.balance} surcharge={invoice.surcharge} total={invoice.total} />
      ) : (
        <>
          <div className="between"><span>Job amount</span><span className="money">{money(invoice.balance)}</span></div>
          <div className="between"><span>Tip</span><span className="money">{money(invoice.tip)}</span></div>
          <div className="between"><strong>Total</strong><strong className="money">{money(invoice.total)}</strong></div>
        </>
      )}
      <p>{invoice.methodLabel}{invoice.last4 ? ` · ending ${invoice.last4}` : ''}</p>
      <p className="muted">{new Date(invoice.createdAt).toLocaleString()}</p>
      {invoice.signatureName ? (
        <div className="stack" data-testid="invoice-signature">
          <p>Approved and signed by {invoice.signatureName}{invoice.signedAt ? ` on ${new Date(invoice.signedAt).toLocaleString()}` : ''}</p>
          <p className="small">Customer signature (from approved estimate {invoice.estimateNumber || invoice.number}). Signing the estimate also signs this invoice.</p>
          {invoice.signatureDataUrl.startsWith('data:image/') && <img className="sign-image" src={invoice.signatureDataUrl} alt={`Signature of ${invoice.signatureName}`} />}
          {(invoice.changeOrderSignatures ?? []).map((order) => (
            <div key={order.number} className="stack">
              <p>Change order CO{order.number} signed by {order.name}{order.signedAt ? ` on ${new Date(order.signedAt).toLocaleString()}` : ''}</p>
              {order.signatureDataUrl.startsWith('data:image/') && <img className="sign-image" src={order.signatureDataUrl} alt={`Signature of ${order.name}`} />}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">No estimate signature on file.</p>
      )}
      {invoice.photos.length > 0 && (
        <div className="invoice-photos">
          {invoice.photos.map((photo) => (
            <figure key={photo.id}>
              <img src={photo.dataUrl} alt={photo.label} />
              <figcaption className="tiny">{photo.label}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <p data-testid="invoice-preview">{invoice.preview}</p>
      <p className="small">{invoice.phone}<br />{invoice.email}</p>
      {asReceipt && invoice.showReview && invoice.reviewUrl && (
        <a className="btn" href={invoice.reviewUrl} target="_blank" rel="noreferrer">Leave us a review</a>
      )}
      <button className="btn secondary" type="button" onClick={() => window.print()}>Print invoice</button>
    </article>
  )
}

export function StaffInvoicePage() {
  usePage('Invoice', true)
  const { id = '' } = useParams()
  const [invoice, setInvoice] = useState<InvoiceView | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api<InvoiceView>(`/api/invoices/${id}`).then(setInvoice).catch((err: Error) => setError(err.message))
  }, [id])
  if (error) return <div className="pad"><p className="error">{error}</p></div>
  if (!invoice) return <div className="pad"><p>Loading the invoice…</p></div>
  return <div className="pad"><InvoiceDocument invoice={invoice} /></div>
}
