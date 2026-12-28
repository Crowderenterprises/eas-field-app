import { isSignatureImage, type InvoiceChangeSignature } from '../shared/signature.ts'

function when(iso: string | null) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date) + ' ET'
}

function SignatureBlock({ title, name, image, signedAt, testId }: { title: string; name: string; image: string; signedAt: string | null; testId: string }) {
  const time = when(signedAt)
  return (
    <div className="stack" data-testid={testId} style={{ borderTop: '1px solid #d3e0e6', paddingTop: 12, marginTop: 12, overflowWrap: 'anywhere' }}>
      <strong>{title}</strong>
      {isSignatureImage(image)
        ? <img src={image} alt={'Signature of ' + name} style={{ display: 'block', width: '100%', maxWidth: 280, maxHeight: 130, objectFit: 'contain', objectPosition: 'left center', background: '#fff' }} />
        : <p style={{ margin: 0 }}>Signed electronically</p>}
      <p style={{ margin: 0 }}>Customer name (printed): <strong>{name}</strong></p>
      {time ? <p style={{ margin: 0 }}>Signed: {time}</p> : null}
    </div>
  )
}

export function InvoiceSignatures({ name, image, signedAt, changeOrders = [] }: { name: string; image?: string; signedAt: string | null; changeOrders?: InvoiceChangeSignature[] }) {
  if (!name && changeOrders.length === 0) return null
  return (
    <div className="invoice-signatures" data-testid="invoice-signature">
      {name ? <SignatureBlock title="Customer signature" name={name} image={image ?? ''} signedAt={signedAt} testId="invoice-customer-signature" /> : null}
      {changeOrders.map((order) => (
        <SignatureBlock key={order.number} title={'Change order CO' + order.number + ' signature'} name={order.name} image={order.signatureDataUrl} signedAt={order.signedAt} testId={'invoice-change-signature-' + order.number} />
      ))}
    </div>
  )
}
