import { BRAND } from '../shared/brand.ts'
import { documentTermsVersion, termsSet } from '../shared/estimateTerms.ts'
import type { InvoiceChangeSignature } from '../shared/signature.ts'
import { InvoiceSignatures } from './invoiceSignatures.tsx'


const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export type EstimateSheetDocument = {
  kind: 'estimate' | 'invoice' | 'change_order'
  number: string
  customerName: string
  customerPhone: string
  serviceAddress: string
  issuedDate: string
  validUntil: string
  lines: { name: string; description: string; quantity: number; unitPrice: number; amount: number }[]
  subtotal: number
  surcharge: number
  total: number
  paid: boolean
  payments: { label: string; amount: number }[]
  signatureName: string
  signedAt: string | null
  signatureDataUrl?: string
  changeOrderSignatures?: InvoiceChangeSignature[]
  photosHeading: string
  photos: { caption: string; dataUrl: string }[]
  /** Terms version stamped when signed ('v6'); missing on documents signed before v6. */
  termsVersion?: string | null
}

function money(amount: number) {
  const cents = Math.round(amount * 100)
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`
}

function longDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return iso
  return `${MONTHS[month - 1]} ${day}, ${year}`
}

function qty(value: number) {
  if (Number.isInteger(value)) return String(value)
  return String(Math.round(value * 1000) / 1000)
}

function titleFor(kind: EstimateSheetDocument['kind']) {
  if (kind === 'invoice') return 'INVOICE'
  if (kind === 'change_order') return 'CHANGE ORDER'
  return 'ESTIMATE'
}

function totalLabel(doc: EstimateSheetDocument) {
  if (doc.kind === 'invoice') return doc.paid ? 'TOTAL PAID' : 'TOTAL INVOICE'
  if (doc.kind === 'change_order') return 'NEW TOTAL'
  return 'TOTAL ESTIMATE'
}

export function EstimateSheet({ document }: { document: EstimateSheetDocument }) {
  const terms = termsSet(documentTermsVersion(Boolean(document.signatureName || document.signedAt), document.termsVersion))
  const TERMS = terms.terms
  return (
    <article className="est-doc" data-testid="estimate-sheet">
      <div className="est-topbar" />
      <div className="est-inner">
        <header className="est-head">
          <img className="est-logo" src="/brand/logo.png" alt="Express Air Solutions" />
          <div className="est-title-block">
            <h1>{titleFor(document.kind)}</h1>
            <div className="est-no">No. {document.number}</div>
          </div>
        </header>
        <p className="est-contact">{BRAND.phone} | {BRAND.email}</p>
        <p className="est-issued">Estimate issued by Crowder Air Solutions LLC</p>

        <section className="est-meta">
          <div>
            <div className="est-k">Prepared for</div>
            <div className="est-who">{document.customerName}</div>
            {document.customerPhone ? <div className="est-sub">{document.customerPhone}</div> : null}
            <div className="est-sub">{document.serviceAddress}</div>
          </div>
          <div className="est-meta-right">
            <div className="est-k">{document.kind === 'invoice' ? 'Invoice date' : 'Estimate date'}</div>
            <div className="est-date">{longDate(document.issuedDate)}</div>
            <div className="est-k est-gap">{document.paid ? 'Status' : 'Valid until'}</div>
            <div className="est-date">{document.paid ? 'Paid' : longDate(document.validUntil)}</div>
          </div>
        </section>

        <table className="est-items">
          <thead>
            <tr>
              <th>Service / item</th>
              <th className="est-qty">Qty</th>
              <th className="est-num">Unit price</th>
              <th className="est-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {document.lines.map((line, index) => (
              <tr key={`${index}-${line.name}`}>
                <td>
                  <span className="est-item-name">{line.name}</span>
                  {line.description ? <span className="est-item-expl" data-testid="estimate-line-description">{line.description}</span> : null}
                </td>
                <td className="est-qty">{qty(line.quantity || 1)}</td>
                <td className="est-num">{money(line.unitPrice)}</td>
                <td className="est-num">{money(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="est-totals">
          <div className="est-tot-row"><span>Subtotal</span><span>{money(document.subtotal)}</span></div>
          <div className="est-tot-note">
            <div>Card surcharge (credit card only) 3%</div>
            <div>{document.surcharge > 0 ? money(document.surcharge) : '$0.00 (Zelle/debit — no surcharge)'}</div>
          </div>
          <div className="est-tot-row"><span>Tax</span><span>{money(0)}</span></div>
          {document.payments.map((payment) => (
            <div className="est-tot-row" key={payment.label}><span>{payment.label}</span><span>{money(-payment.amount)}</span></div>
          ))}
          <div className="est-total-box"><span>{totalLabel(document)}</span><span>{money(document.total)}</span></div>
        </div>

        <p className="est-fine">{terms.paymentOptions}</p>
        <p className="est-fine">Final scope and pricing are subject to site conditions and customer approval.</p>

        <section className="est-page">
          <div className="est-page-head">
            <div className="est-kicker">Terms & acceptance</div>
            <div className="est-no">No. {document.number}</div>
          </div>
          <h2>Estimate/Invoice Terms</h2>
          <p className="est-seller">
            Seller: {BRAND.name} | {BRAND.phone} | {BRAND.email}
            <br />
            Date of transaction: {longDate(document.issuedDate)}
          </p>
          <div className="est-terms">
            {TERMS.map((term, index) => (
              terms.inlineHeadings ? (
                <div className="est-term" key={term.title} style={{ padding: '5px 8px', lineHeight: 1.35 }}>
                  <div className={term.strong ? 'est-term-body strong' : 'est-term-body'}>
                    <span className="est-term-title">{index + 1}. {term.title}. </span>{term.body}
                  </div>
                </div>
              ) : (
                <div className="est-term" key={term.title}>
                  <div className="est-term-title">{index + 1}. {term.title}</div>
                  <div className={term.strong ? 'est-term-body strong' : 'est-term-body'}>{term.body}</div>
                </div>
              )
            ))}
          </div>
          {document.kind === 'invoice' ? (
            document.signatureName || document.changeOrderSignatures?.length ? (
              <>
                {document.signatureName ? <p className="est-accept">{terms.acceptance}</p> : null}
                <InvoiceSignatures name={document.signatureName} image={document.signatureDataUrl} signedAt={document.signedAt} changeOrders={document.changeOrderSignatures} />
              </>
            ) : null
          ) : (
            <>
              <p className="est-accept">{terms.acceptance}</p>
              {document.signatureName ? <p className="est-signed">Signed by {document.signatureName}</p> : null}
            </>
          )}
        </section>

        <section className="est-page" data-testid="estimate-photos">
          <div className="est-page-head">
            <div className="est-kicker">Photos</div>
            <div className="est-no">No. {document.number}</div>
          </div>
          <h2>{document.photosHeading || 'Job Photos'}</h2>
          {document.photos.length === 0 ? <p className="est-fine">No photos were attached to this estimate.</p> : null}
          {document.photos.map((photo, index) => (
            <figure key={`${photo.caption}-${index}`}>
              <img src={photo.dataUrl} alt={photo.caption || `Photo ${index + 1}`} />
              <figcaption>Photo {index + 1}: {photo.caption || 'Job photo'}</figcaption>
            </figure>
          ))}
        </section>

        <footer className="est-foot">Thank you for choosing Express Air Solutions.</footer>
      </div>
    </article>
  )
}
