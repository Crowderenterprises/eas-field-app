import { formatAddress } from '../shared/format.ts'
import type { Customer, Job, Photo, StoreData } from '../shared/types.ts'

export const DEFAULT_ESTIMATES_URL = 'https://estimates.expressairsolutions.com'

export function estimatesBaseUrl(env: NodeJS.ProcessEnv = process.env) {
  return (env.EAS_ESTIMATES_URL?.trim() || DEFAULT_ESTIMATES_URL).replace(/\/$/, '')
}

export function estimatesApiKey(env: NodeJS.ProcessEnv = process.env) {
  return env.EAS_ESTIMATES_API_KEY?.trim() ?? ''
}

export function estimatesConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(estimatesApiKey(env))
}

function contactIdFor(data: StoreData, customerId: string) {
  return data.crmLinks?.find((link) => link.kind === 'contact' && link.localId === customerId)?.remoteId ?? ''
}

function photoPayload(photos: Photo[]) {
  return photos.slice(0, 8).flatMap((photo) => {
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(photo.dataUrl)
    if (!match) return []
    const contentType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
    const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
    return [{
      filename: `${photo.kind}-${photo.id}.${ext}`,
      content_type: contentType,
      data_base64: match[2],
      caption: `${photo.label} ${photo.kind.toUpperCase()}`.trim(),
    }]
  })
}

export function estimateCreatePayload(data: StoreData, job: Job, customer: Customer) {
  const email = customer.email.toLowerCase().includes('enterprisescrowder') ? '' : customer.email
  return {
    date: job.date,
    contact: {
      name: customer.name,
      phone: customer.phone,
      email,
      service_address: formatAddress(customer),
    },
    contact_id: contactIdFor(data, customer.id),
    category: job.lines[0]?.name ?? 'Service',
    photos_heading: 'Before and after photos',
    line_items: job.lines.map((line) => {
      // The line price is the price for one. The signing site multiplies by qty.
      const qty = line.quantity && line.quantity > 0 ? line.quantity : 1
      return {
        description: line.name,
        explanation: line.description,
        qty,
        unit_price_cents: Math.round(line.price * 100),
      }
    }),
    photos: photoPayload(data.photos.filter((photo) => photo.jobId === job.id)),
  }
}

export async function createRemoteEstimate(input: {
  data: StoreData
  job: Job
  customer: Customer
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<{ token: string; number: string; url: string; id: string }> {
  const env = input.env ?? process.env
  const key = estimatesApiKey(env)
  if (!key) throw new Error('EAS_ESTIMATES_API_KEY is not set.')
  const response = await (input.fetchImpl ?? fetch)(`${estimatesBaseUrl(env)}/api/v1/estimates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(estimateCreatePayload(input.data, input.job, input.customer)),
  })
  const body = await response.json().catch(() => ({})) as { token?: string; number?: string; url?: string; id?: string; error?: string }
  if (!response.ok || !body.token || !body.url) {
    throw new Error(body.error || 'The estimate signing link could not be created.')
  }
  return { token: body.token, number: body.number || '', url: body.url, id: body.id || '' }
}

export type RemoteEstimateStatus = {
  status: string
  signedAt: string | null
  signerName: string
  signerIp: string
  signatureFileId: string
  signaturePng: string
}

function signatureDataUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('data:image/')) return trimmed
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed) && trimmed.length > 40) return `data:image/png;base64,${trimmed.replace(/\s+/g, '')}`
  return ''
}

export async function readRemoteEstimate(token: string, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<RemoteEstimateStatus> {
  const key = estimatesApiKey(env)
  if (!key) throw new Error('EAS_ESTIMATES_API_KEY is not set.')
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/api/v1/estimates/${encodeURIComponent(token)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  const body = await response.json().catch(() => ({})) as {
    status?: string
    signed_at?: string | null
    signer_name?: string | null
    signer_ip?: string | null
    signature_file_id?: string | null
    signatureFileId?: string | null
    signature_png?: string | null
    signaturePng?: string | null
    error?: string
  }
  if (!response.ok) throw new Error(body.error || 'The estimate status could not be read.')
  return {
    status: body.status ?? '',
    signedAt: body.signed_at ?? null,
    signerName: body.signer_name ?? '',
    signerIp: body.signer_ip ?? '',
    signatureFileId: body.signature_file_id || body.signatureFileId || '',
    signaturePng: signatureDataUrl(body.signature_png || body.signaturePng || ''),
  }
}

async function signatureFileIdFromPublicPage(token: string, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/e/${encodeURIComponent(token)}`, { headers: { Accept: 'text/html' } })
  if (!response.ok) return ''
  const html = await response.text()
  const match = html.match(new RegExp(`/api/e/${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/files/([A-Za-z0-9_-]+)[^>]*alt="Signature of `))
    || html.match(/alt="Signature of [^"]*"[^>]*src="\/api\/e\/[^"]+\/files\/([A-Za-z0-9_-]+)"/)
    || html.match(/src="\/api\/e\/[^"]+\/files\/([A-Za-z0-9_-]+)"[^>]*alt="Signature of /)
  return match?.[1] ?? ''
}

export async function readRemoteSignature(token: string, remote: RemoteEstimateStatus, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch) {
  if (remote.signaturePng.startsWith('data:image/')) return remote.signaturePng
  let fileId = remote.signatureFileId
  if (!fileId) {
    try {
      fileId = await signatureFileIdFromPublicPage(token, env, fetchImpl)
    } catch (error) {
      console.info(`Signature page lookup failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      fileId = ''
    }
  }
  if (!fileId) return ''
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/api/e/${encodeURIComponent(token)}/files/${encodeURIComponent(fileId)}`)
  if (!response.ok) return ''
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length < 8 || bytes.length > 500_000) return ''
  return `data:image/png;base64,${bytes.toString('base64')}`
}

export function estimateSignMessage(customerName: string, url: string) {
  const first = customerName.trim().split(/\s+/)[0] || 'there'
  const greeting = first === 'there' ? 'Hi there,' : `Hi ${first},`
  return `${greeting} here is your estimate from Express Air Solutions. Review the work, photos, and price, then sign here: ${url} Questions? Call (470) 470-4078.`
}

export type RemoteEstimateDetails = RemoteEstimateStatus & {
  id: string
  number: string
  totalCents: number
  customerName: string
  customerPhone: string
  customerEmail: string
  serviceAddress: string
  contactId: string
  discountCents: number
  taxCents: number
  lineItems: { description: string; explanation: string; qty: number; unitPriceCents: number }[]
}

/** Full estimate (lines, total, customer) from the estimates site, used for pay-only records. */
export async function readRemoteEstimateDetails(token: string, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<RemoteEstimateDetails> {
  const key = estimatesApiKey(env)
  if (!key) throw new Error('EAS_ESTIMATES_API_KEY is not set.')
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/api/v1/estimates/${encodeURIComponent(token)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new Error(String(body.error || 'The estimate could not be read.'))
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
  const items = Array.isArray(body.line_items) ? body.line_items as Record<string, unknown>[] : []
  return {
    status: str(body.status),
    signedAt: typeof body.signed_at === 'string' ? body.signed_at : null,
    signerName: str(body.signer_name),
    signerIp: str(body.signer_ip),
    signatureFileId: str(body.signature_file_id) || str(body.signatureFileId),
    signaturePng: signatureDataUrl(str(body.signature_png) || str(body.signaturePng)),
    id: str(body.id),
    number: str(body.number),
    totalCents: num(body.total_cents),
    customerName: str(body.customer_name),
    customerPhone: str(body.customer_phone),
    customerEmail: str(body.customer_email),
    serviceAddress: str(body.service_address),
    contactId: str(body.contact_id),
    discountCents: num(body.discount_cents),
    taxCents: num(body.tax_cents),
    lineItems: items.map((item) => ({
      description: str(item.description),
      explanation: str(item.explanation),
      qty: num(item.qty) || 1,
      unitPriceCents: num(item.unit_price_cents),
    })),
  }
}

export type RemoteEstimateListItem = { id: string; number: string; status: string; signedAt: string | null; token: string; customerName: string; totalCents: number }

export async function listRemoteEstimates(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<RemoteEstimateListItem[]> {
  const key = estimatesApiKey(env)
  if (!key) throw new Error('EAS_ESTIMATES_API_KEY is not set.')
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/api/v1/estimates`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  const body = await response.json().catch(() => ({})) as { estimates?: Record<string, unknown>[]; error?: string }
  if (!response.ok) throw new Error(body.error || 'The estimates list could not be read.')
  return (body.estimates ?? []).map((item) => {
    const url = typeof item.url === 'string' ? item.url : ''
    const token = typeof item.token === 'string' && item.token ? item.token : (url.split('/e/')[1] ?? '').split(/[/?#]/)[0] ?? ''
    return {
      id: String(item.id ?? ''),
      number: String(item.number ?? ''),
      status: String(item.status ?? ''),
      signedAt: typeof item.signed_at === 'string' ? item.signed_at : null,
      token,
      customerName: String(item.customer_name ?? ''),
      totalCents: Number(item.total_cents) || 0,
    }
  })
}
