import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { surchargeReceiptLabel } from '../shared/billing.ts'
import { money } from '../shared/format.ts'
import { api } from './api.ts'
import { Logo, usePage } from './ui.tsx'

export type InvoiceView = {
  id: string
  number: string
  customerName: string
  lines: { name: string; price: number }[]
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
}

export function InvoiceDocument({ invoice }: { invoice: InvoiceView }) {
  return (
    <article className="receipt invoice-sheet" data-testid="invoice-sheet">
      <p className="tiny">Invoice {invoice.number}</p>
      <Logo small />
      <strong>{invoice.business}</strong>
      <p className="muted">{invoice.legalName}</p>
      <p>{invoice.customerName}</p>
      {invoice.lines.map((line) => (
        <div className="between" key={line.name}>
          <span>{line.name}</span>
          <span className="money">{money(line.price)}</span>
        </div>
      ))}
      <div className="between"><span>Job amount</span><span className="money">{money(invoice.balance)}</span></div>
      {invoice.surcharge > 0 && (
        <div className="between"><span>{surchargeReceiptLabel(invoice.surchargePercent, invoice.surcharge)}</span></div>
      )}
      <div className="between"><span>Tip</span><span className="money">{money(invoice.tip)}</span></div>
      <div className="between"><strong>Total</strong><strong className="money">{money(invoice.total)}</strong></div>
      <p>{invoice.methodLabel}{invoice.last4 ? ` · ending ${invoice.last4}` : ''}</p>
      <p className="muted">{new Date(invoice.createdAt).toLocaleString()}</p>
      {invoice.signatureDataUrl ? (
        <div className="stack">
          <p>Signed by {invoice.signatureName}{invoice.signedAt ? ` · ${new Date(invoice.signedAt).toLocaleString()}` : ''}</p>
          <img className="sign-image" src={invoice.signatureDataUrl} alt={`Signature of ${invoice.signatureName}`} />
        </div>
      ) : (
        <p className="muted">No pay-page signature on file.</p>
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
      {invoice.showReview && invoice.reviewUrl && (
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
