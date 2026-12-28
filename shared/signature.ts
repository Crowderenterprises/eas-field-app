/** True for a real stored signature image. The CRM sync stores the placeholder "data:image/png;base64,crm". */
export function isSignatureImage(value: string | null | undefined): value is string {
  if (!value) return false
  if (value.startsWith('data:image/png;base64,iVBOR')) return true
  if (/^data:image\/(jpeg|jpg);base64,\/9j\//i.test(value)) return true
  return false
}

export type InvoiceChangeSignature = { number: number; name: string; signedAt: string | null; signatureDataUrl: string }
