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
    const match = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(photo.dataUrl)
    if (!match) return []
    return [{
      filename: `${photo.kind}-${photo.id}.jpg`,
      content_type: match[1],
      data_base64: match[2],
      caption: `${photo.label} ${photo.kind.toUpperCase()}`.trim(),
    }]
  })
}

export function estimateCreatePayload(data: StoreData, job: Job, customer: Customer) {
  const email = customer.email.toLowerCase().includes('gmail.com') || customer.email.toLowerCase().includes('enterprisescrowder') ? '' : customer.email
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
    line_items: job.lines.map((line) => ({
      description: line.name,
      explanation: [line.description, line.quantity && line.quantity !== 1 ? `Quantity ${line.quantity}` : ''].filter(Boolean).join(' '),
      qty: 1,
      unit_price_cents: Math.round(line.price * 100),
    })),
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

export async function readRemoteEstimate(token: string, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch) {
  const key = estimatesApiKey(env)
  if (!key) throw new Error('EAS_ESTIMATES_API_KEY is not set.')
  const response = await fetchImpl(`${estimatesBaseUrl(env)}/api/v1/estimates/${encodeURIComponent(token)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  const body = await response.json().catch(() => ({})) as { status?: string; signed_at?: string | null; signer_name?: string | null; error?: string }
  if (!response.ok) throw new Error(body.error || 'The estimate status could not be read.')
  return { status: body.status ?? '', signedAt: body.signed_at ?? null, signerName: body.signer_name ?? '' }
}

export function estimateSignMessage(customerName: string, url: string) {
  const first = customerName.trim().split(/\s+/)[0] || 'there'
  const greeting = first === 'there' ? 'Hi there,' : `Hi ${first},`
  return `${greeting} here is your estimate from Express Air Solutions. Review the work, photos, and price, then sign here: ${url} Questions? Call (470) 470-4078.`
}
