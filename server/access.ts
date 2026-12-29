import { AsyncLocalStorage } from 'node:async_hooks'
import { createPublicKey, createVerify } from 'node:crypto'
import type { Request } from 'express'
import { nyDateISO, techCalendarBounds } from '../shared/format.ts'
import type { StoreData } from '../shared/types.ts'
import { stripHome } from '../shared/homePrivacy.ts'
import { scopeDispatcher } from './dispatchScope.ts'
import { stripMbSync } from './mbSync.ts'
import { sampleDataOn } from './sampleData.ts'

export type Viewer = {
  role: 'owner' | 'office' | 'dispatcher' | 'technician'
  techId: string | null
  name: string
  userId?: string
}

export function isOfficeRole(role: string | null | undefined) {
  return role === 'owner' || role === 'office'
}

export function isDispatchRole(role: string | null | undefined) {
  return role === 'owner' || role === 'office' || role === 'dispatcher'
}

export function dispatchOnly() {
  const viewer = currentViewer()
  if (viewer && !isDispatchRole(viewer.role)) throw new AccessError(403, 'The office handles that.')
}

export function financeOnly() {
  const viewer = currentViewer()
  if (viewer?.role === 'dispatcher') throw new AccessError(403, 'The dispatcher cannot open money.')
}

export class AccessError extends Error {
  status: number
  email?: string
  constructor(status: number, message: string, email?: string) {
    super(message)
    this.status = status
    this.email = email
  }
}

const viewers = new AsyncLocalStorage<Viewer | null>()

export function runAs<T>(viewer: Viewer | null, fn: () => T): T {
  return viewers.run(viewer, fn)
}

export function currentViewer(): Viewer | null {
  return viewers.getStore() ?? null
}

export type AuthPlan = {
  mode: 'demo' | 'local' | 'accounts' | 'google' | 'unconfigured'
  ready: boolean
  missing: string[]
  issuer: string
  audience: string
  jwksUrl: string
  storesPasswords: boolean
}

export function authPlan(env: NodeJS.ProcessEnv = process.env): AuthPlan {
  const googleReady = Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim())
  const sampleOn = (env.SAMPLE_DATA ?? 'on').trim().toLowerCase() !== 'off'
  const authMode = (env.AUTH_MODE ?? '').trim().toLowerCase()
  const googleSwitch = authMode === 'google'
  const mode = sampleOn && !googleSwitch
    ? (authMode === 'local' ? 'local' : authMode === 'accounts' ? 'accounts' : 'demo')
    : !sampleOn && !googleReady
      ? 'unconfigured'
      : googleSwitch || googleReady
        ? 'google'
        : 'demo'
  const issuer = env.AUTH_ISSUER?.trim() ?? ''
  const audience = env.AUTH_AUDIENCE?.trim() ?? ''
  const jwksUrl = env.AUTH_JWKS_URL?.trim() ?? ''
  const missing: string[] = []
  if (mode === 'local') {
    if (!env.LOCAL_ADMIN_USERNAME?.trim()) missing.push('LOCAL_ADMIN_USERNAME')
    if (!env.LOCAL_ADMIN_PASSWORD || env.LOCAL_ADMIN_PASSWORD.length < 8) missing.push('LOCAL_ADMIN_PASSWORD')
  }
  if (mode === 'accounts') {
    if (!issuer) missing.push('AUTH_ISSUER')
    if (!audience) missing.push('AUTH_AUDIENCE')
    if (!jwksUrl) missing.push('AUTH_JWKS_URL')
  }
  if (mode === 'google') {
    if (!env.GOOGLE_CLIENT_ID?.trim()) missing.push('GOOGLE_CLIENT_ID')
    if (!env.GOOGLE_CLIENT_SECRET?.trim()) missing.push('GOOGLE_CLIENT_SECRET')
    if ((env.SESSION_SECRET?.trim() ?? '').length < 16) missing.push('SESSION_SECRET')
    if (!(env.OWNER_GOOGLE_EMAILS ?? '').split(',').some((email) => email.trim().includes('@'))) missing.push('OWNER_GOOGLE_EMAILS')
  }
  return {
    mode,
    ready: mode !== 'demo' && mode !== 'unconfigured' && missing.length === 0,
    missing,
    issuer,
    audience,
    jwksUrl,
    storesPasswords: mode === 'local',
  }
}

export function rejectPassword(body: unknown) {
  if (body && typeof body === 'object' && 'password' in body) {
    throw new AccessError(400, 'Use the sign-in screen. This address does not take a password.')
  }
}

type Jwk = { kty?: string; kid?: string; n?: string; e?: string; alg?: string; use?: string }

let keyCache: { url: string; keys: Jwk[]; at: number } | null = null

export function clearKeyCache() {
  keyCache = null
}

export function bearerToken(req: Request): string {
  const header = req.header('authorization') ?? ''
  return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
}

export async function verifyAccessToken(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Viewer> {
  const plan = authPlan(env)
  if (!plan.ready) {
    throw new AccessError(503, `Sign-in is not ready. Still needed: ${plan.missing.join(', ')}.`)
  }
  if (!token || token.length > 8000 || token.split('.').length !== 3) {
    throw new AccessError(401, 'Sign-in is required.')
  }
  const [encodedHeader, encodedPayload, encodedSignature] = token.split('.')
  let header: { alg?: string; kid?: string }
  let claims: Record<string, unknown>
  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as { alg?: string; kid?: string }
    claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    throw new AccessError(401, 'Sign-in token is not valid.')
  }
  if (header.alg !== 'RS256') throw new AccessError(401, 'Sign-in token is not valid.')
  const keys = await readKeys(plan.jwksUrl, fetchImpl)
  const jwk = keys.find((key) => key.kty === 'RSA' && (!header.kid || key.kid === header.kid))
  if (!jwk) throw new AccessError(401, 'Sign-in key was not found.')
  const key = createPublicKey({ key: jwk as never, format: 'jwk' })
  const valid = createVerify('RSA-SHA256').update(`${encodedHeader}.${encodedPayload}`).verify(key, Buffer.from(encodedSignature, 'base64url'))
  if (!valid) throw new AccessError(401, 'Sign-in token is not valid.')
  if (claims.iss !== plan.issuer) throw new AccessError(401, 'Sign-in token is from the wrong issuer.')
  const audience = claims.aud
  const audiences = Array.isArray(audience) ? audience : [audience]
  if (!audiences.includes(plan.audience)) throw new AccessError(401, 'Sign-in token is for a different app.')
  const expires = Number(claims.exp)
  if (!Number.isFinite(expires) || expires * 1000 <= Date.now()) throw new AccessError(401, 'Sign-in token has expired.')
  const role = claims.role === 'owner' ? 'owner' : claims.role === 'office' ? 'office' : claims.role === 'dispatcher' ? 'dispatcher' : claims.role === 'technician' ? 'technician' : null
  if (!role) throw new AccessError(401, 'Sign-in token needs a role of owner, office, dispatcher, or technician.')
  const techId = typeof claims.techId === 'string' && claims.techId ? claims.techId : null
  if (role === 'technician' && !techId) throw new AccessError(401, 'A technician sign-in needs a techId.')
  const name = typeof claims.name === 'string' && claims.name ? claims.name : role === 'technician' ? 'Technician' : role === 'dispatcher' ? 'Naomi' : 'Office'
  return { role, techId, name }
}

async function readKeys(url: string, fetchImpl: typeof fetch): Promise<Jwk[]> {
  if (keyCache && keyCache.url === url && Date.now() - keyCache.at < 5 * 60 * 1000) return keyCache.keys
  const response = await fetchImpl(url)
  if (!response.ok) throw new AccessError(401, 'The sign-in keys could not be read.')
  const body = (await response.json()) as { keys?: Jwk[] }
  if (!Array.isArray(body.keys) || body.keys.length === 0) throw new AccessError(401, 'The sign-in keys could not be read.')
  keyCache = { url, keys: body.keys, at: Date.now() }
  return body.keys
}

export function officeOnly() {
  const viewer = currentViewer()
  if (viewer && !isOfficeRole(viewer.role)) throw new AccessError(403, 'The office handles that.')
}

export function ownerOnly() {
  const viewer = currentViewer()
  if (viewer && viewer.role !== 'owner') throw new AccessError(403, 'Only the owner can open that.')
}

export function optimizeOnly() {
  const viewer = currentViewer()
  if (viewer && viewer.role !== 'owner' && viewer.role !== 'dispatcher') {
    throw new AccessError(403, 'Only the owner or dispatcher can optimize a route.')
  }
}

export function ownJob(data: StoreData, jobId: string) {
  const viewer = currentViewer()
  if (!viewer || isOfficeRole(viewer.role)) return
  if (!viewer.techId) throw new AccessError(403, 'That job is assigned to someone else.')
  const job = data.jobs.find((entry) => entry.id === jobId)
  if (job && job.techId !== viewer.techId) throw new AccessError(403, 'That job is assigned to someone else.')
}

export function ownTech(techId: string) {
  const viewer = currentViewer()
  if (!viewer || isOfficeRole(viewer.role)) return
  if (viewer.techId !== techId) throw new AccessError(403, 'That time record belongs to someone else.')
}

export function ownEstimate(techId: string | null) {
  const viewer = currentViewer()
  if (!viewer || isOfficeRole(viewer.role)) return
  if (techId !== viewer.techId) throw new AccessError(403, 'That estimate belongs to someone else.')
}

export function scopeStore(data: StoreData, viewer: Viewer): StoreData {
  if (viewer.role === 'dispatcher') return stripMbSync(scopeDispatcher(data))
  if (isOfficeRole(viewer.role)) {
    const office = {
      ...data,
      techs: viewer.role === 'owner' ? data.techs : data.techs.map(stripHome),
      users: [],
      sessions: [],
      auditLog: viewer.role === 'owner' ? (data.auditLog ?? []) : [],
      googleAllowlist: data.googleAllowlist ?? [],
      tapAttempts: [],
      surchargeRefunds: data.surchargeRefunds ?? [],
    }
    return viewer.role === 'owner' ? office : stripMbSync(office)
  }
  const window = sampleDataOn() ? null : techCalendarBounds(nyDateISO())
  const techId = viewer.techId
  const jobs = techId ? data.jobs.filter((job) => job.techId === techId && job.status !== 'cancelled' && (!window || (job.date >= window.start && job.date <= window.end))) : []
  const jobIds = new Set(jobs.map((job) => job.id))
  const estimates = techId ? data.estimates.filter((estimate) => estimate.techId === techId) : []
  const customerIds = new Set<string>([
    ...jobs.map((job) => job.customerId),
    ...estimates.map((estimate) => estimate.customerId),
  ])
  const scoped: StoreData = {
    ...data,
    techs: techId ? data.techs.filter((tech) => tech.id === techId) : [],
    customers: data.customers.filter((customer) => customerIds.has(customer.id)),
    jobs,
    payments: data.payments.filter((payment) => jobIds.has(payment.jobId)),
    links: data.links.filter((link) => jobIds.has(link.jobId)),
    messages: data.messages.filter((message) => jobIds.has(message.jobId)),
    estimates,
    timeEntries: [],
    reviews: data.reviews.filter((review) => jobIds.has(review.jobId)),
    payouts: techId ? data.payouts.filter((payout) => payout.techId === techId) : [],
    payoutWeeks: techId ? (data.payoutWeeks ?? []).filter((row) => row.techId === techId) : [],
    cashHandoffs: techId ? (data.cashHandoffs ?? []).filter((row) => row.techId === techId) : [],
    settlements: [],
    photos: data.photos.filter((photo) => jobIds.has(photo.jobId)),
    invoices: (data.invoices ?? []).filter((invoice) => jobIds.has(invoice.jobId)),
    changeOrders: (data.changeOrders ?? []).filter((order) => jobIds.has(order.jobId)),
    documentSends: (data.documentSends ?? []).filter((row) => jobIds.has(row.jobId)),
    activity: data.activity.filter((entry) => entry.jobId != null && jobIds.has(entry.jobId)),
    crmOutbox: (data.crmOutbox ?? []).filter((event) => event.jobId != null && jobIds.has(event.jobId)),
    unmatchedPayments: [],
    unmatchedZelle: [],
    zelleAlerts: [],
    surchargeRefunds: [],
    auditLog: [],
    calendarOutbox: (data.calendarOutbox ?? []).filter((entry) => jobIds.has(entry.jobId)),
    users: [],
    sessions: [],
    googleAllowlist: [],
    payRuleLog: techId ? (data.payRuleLog ?? []).filter((entry) => entry.techId === techId) : [],
    zipMoves: [],
    crmLinks: [],
    processedWebhooks: [],
    processedStripeIds: [],
    tapAttempts: [],
    syncPlan: [],
  }
  return stripMbSync(scoped)
}
