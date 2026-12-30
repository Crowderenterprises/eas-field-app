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
  /** Terms version the customer signed under, from the estimates site: 'v6', 'legacy', or null until signed / on an older site. */
  termsVersion: string | null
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
    terms_version?: string | null
    termsVersion?: string | null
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
    termsVersion: body.terms_version ?? body.termsVersion ?? null,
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
