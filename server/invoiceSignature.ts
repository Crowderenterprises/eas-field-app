import { isSignatureImage } from '../shared/signature.ts'
import type { Estimate, Job, StoreData } from '../shared/types.ts'
import { estimatesBaseUrl, estimatesConfigured, readRemoteEstimate, readRemoteSignature } from './estimatesApi.ts'

export type InvoiceSignature = { signed: boolean; name: string; image: string; signedAt: string | null; termsVersion?: string | null }
type Cached = { value: InvoiceSignature | null; until: number; localSigned: boolean }
const cache = new Map<string, Cached>()

function validTime(value: string | null | undefined): string | null {
  if (!value) return null
  return Number.isNaN(new Date(value).getTime()) ? null : value
}

export function localInvoiceSignature(data: StoreData, job: Job, estimate?: Estimate): InvoiceSignature {
  const est = estimate ?? data.estimates.find((entry) => entry.jobId === job.id)
  if (isSignatureImage(job.paySignDataUrl)) {
    const name = job.paySignName && job.paySignName !== 'Signed in CRM' ? job.paySignName : (est?.signatureName || data.customers.find((entry) => entry.id === job.customerId)?.name || '')
    return { signed: true, name, image: job.paySignDataUrl, signedAt: validTime(job.paySignedAt) ?? validTime(est?.signedAt) }
  }
  if (est && isSignatureImage(est.signatureDataUrl) && (est.status === 'signed' || est.signatureName)) {
    return { signed: true, name: est.signatureName || data.customers.find((entry) => entry.id === job.customerId)?.name || '', image: est.signatureDataUrl, signedAt: validTime(est.signedAt) ?? validTime(job.paySignedAt) }
  }
  const signed = Boolean(job.paySignedAt || job.paySignName || job.remoteSignedAt || job.estimateRemoteStatus === 'approved' || est?.status === 'signed')
  if (!signed) return { signed: false, name: '', image: '', signedAt: null }
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  const names = [job.paySignName, est?.signatureName, customer?.name].map((value) => (value ?? '').trim())
  const name = names.find((value) => value && value !== 'Signed in CRM' && value !== 'Signed') || 'Customer'
  return { signed: true, name, image: '', signedAt: validTime(job.remoteSignedAt) ?? validTime(job.paySignedAt) ?? validTime(est?.signedAt) }
}

/** The signature for an invoice. When the app has no image, reads the one saved on the estimates site. Never writes data. */
export async function resolveInvoiceSignature(data: StoreData, job: Job, estimate?: Estimate, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = globalThis.fetch): Promise<InvoiceSignature> {
  const local = localInvoiceSignature(data, job, estimate)
  if (local.image || !job.estimateSignToken || !estimatesConfigured(env)) return local
  const key = estimatesBaseUrl(env) + ':' + job.estimateSignToken
  const hit = cache.get(key)
  if (hit && hit.until > Date.now() && (hit.value || hit.localSigned === local.signed)) return hit.value ?? local
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const bounded = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => fetchImpl(input, { ...init, signal: controller.signal })) as typeof fetch
    const remote = await Promise.race([
      (async () => {
        const status = await readRemoteEstimate(job.estimateSignToken, env, bounded)
        if (status.status !== 'approved') return null
        const image = await readRemoteSignature(job.estimateSignToken, status, env, bounded).catch(() => '')
        return { status, image }
      })(),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timeout')))),
    ])
    if (!remote) {
      remember(key, { value: null, until: Date.now() + 15_000, localSigned: local.signed })
      return local
    }
    const value: InvoiceSignature = {
      signed: true,
      termsVersion: remote.status.termsVersion ?? null,
      name: remote.status.signerName.trim() || local.name || data.customers.find((entry) => entry.id === job.customerId)?.name || 'Customer',
      image: isSignatureImage(remote.image) ? remote.image : '',
      signedAt: validTime(remote.status.signedAt) ?? local.signedAt,
    }
    remember(key, { value, until: Date.now() + (value.image ? 6 * 60 * 60 * 1000 : 60_000), localSigned: local.signed })
    return value
  } catch {
    remember(key, { value: null, until: Date.now() + 30_000, localSigned: local.signed })
    return local
  } finally {
    clearTimeout(timer)
  }
}

function remember(key: string, value: Cached) {
  if (cache.size > 500) cache.clear()
  cache.set(key, value)
}

export function invoiceChangeSignatures(data: StoreData, jobId: string) {
  return (data.changeOrders ?? []).filter((entry) => entry.jobId === jobId && entry.status === 'signed').map((entry) => ({
    number: entry.number,
    name: entry.signatureName || 'Customer',
    signedAt: validTime(entry.signedAt),
    signatureDataUrl: isSignatureImage(entry.signatureDataUrl) ? entry.signatureDataUrl : '',
  }))
}
