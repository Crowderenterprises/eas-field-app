import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { formatAddress, round2 } from '../shared/format.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { jobPrice, lineAmount, lineQuantity } from '../shared/selectors.ts'
import type { Job, Payment, StoreData } from '../shared/types.ts'

/**
 * Outgoing event feed for Mister Brush jobs only.
 * Every saved change is compared with the copy from before the save; changes on jobs whose
 * source is mister_brush become events that are POSTed to MB_SYNC_WEBHOOK_URL.
 * When MB_SYNC_WEBHOOK_URL is unset the feed does nothing and stores nothing.
 */

export type MbSyncType =
  | 'on_my_way'
  | 'started'
  | 'estimate_saved'
  | 'estimate_signed'
  | 'photos_added'
  | 'payment_received'
  | 'completed'
  | 'cancelled'
  | 'rescheduled'
  | 'status_changed'

/** Customer status carried by a status_changed event. status is 'cleared' when the update was removed. */
export type MbStatusChange = {
  status: 'follow_up' | 'call_back' | 'reschedule_needed' | 'lost' | 'cancelled' | 'cleared'
  /** YYYY-MM-DD, or ''. */
  date: string
  /** HH:MM, or ''. */
  time: string
  /** Quoted amount, or null. */
  amount: number | null
  note: string
  reason: string
}

export type MbSyncPayload = {
  eventId: string
  type: MbSyncType
  occurredAt: string
  job: { number: string; id: string; date: string; window: string; status: string }
  customer: { name: string; phone: string; address: string }
  items: { name: string; qty: number; price: number }[]
  discount: number
  total: number
  payment: { method: string; amount: number; tip: number } | null
  photos: { kind: string; url: string }[]
  invoicePdfUrl: string | null
  /** Only on status_changed events: the customer status set from the job's "Update status" menu. */
  statusChange?: MbStatusChange
}

export type MbSyncOutboxEntry = {
  eventId: string
  type: MbSyncType
  jobId: string
  jobNumber: string
  occurredAt: string
  status: 'queued' | 'sent' | 'failed'
  attempts: number
  lastError: string
  sentAt: string | null
  /** Payment that triggered a payment_received event. */
  paymentId?: string
  /** Photo ids for a photos_added event. */
  photoIds?: string[]
  /** Customer status at the time of a status_changed event. */
  statusChange?: MbStatusChange
  fingerprint: string
}

type PhotoBatch = { jobId: string; photoIds: string[]; firstAt: string; dueAt: number }

type MbSyncData = StoreData & {
  mbSyncOutbox?: MbSyncOutboxEntry[]
  mbSyncPhotoBatches?: PhotoBatch[]
}

export const PHOTO_DEBOUNCE_MS = 2 * 60_000
const OUTBOX_LIMIT = 300
const MAX_ATTEMPTS = 3

export function mbSyncOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.MB_SYNC_WEBHOOK_URL?.trim())
}

export function isMisterBrushJob(job: (Pick<Job, 'source'> & { payOnly?: boolean; keepOffMisterBrush?: boolean }) | undefined | null): boolean {
  if (job && (job.payOnly || job.keepOffMisterBrush)) return false
  return Boolean(job && job.source === 'mister_brush')
}

export function photoDebounceMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.MB_SYNC_PHOTO_DEBOUNCE_MS)
  return Number.isFinite(raw) && raw >= 0 && env.MB_SYNC_PHOTO_DEBOUNCE_MS?.trim() ? raw : PHOTO_DEBOUNCE_MS
}

function retryDelays(env: NodeJS.ProcessEnv = process.env): number[] {
  const raw = Number(env.MB_SYNC_RETRY_BASE_MS)
  const base = Number.isFinite(raw) && raw >= 0 && env.MB_SYNC_RETRY_BASE_MS?.trim() ? raw : 2000
  return [base, base * 4]
}

type JobSnap = {
  source: string
  status: string
  date: string
  start: string
  end: string
  lines: string
  signed: boolean
  photos: string[]
  paid: string[]
  customerUpdate: string
}

export type MbSnapshot = Map<string, JobSnap>

function signedOf(job: Job): boolean {
  return Boolean(job.paySignedAt || job.remoteSignedAt)
}

export function customerUpdateKey(job: Job): string {
  const update = job.customerUpdate
  if (!update) return ''
  return JSON.stringify([update.status, update.date, update.time, update.quotedAmount, update.note, update.reason, update.updatedAt])
}

export function statusChangeOf(job: Job): MbStatusChange {
  const update = job.customerUpdate
  if (!update) return { status: 'cleared', date: '', time: '', amount: null, note: '', reason: '' }
  return {
    status: update.status,
    date: update.date || '',
    time: update.time || '',
    amount: update.quotedAmount ?? null,
    note: update.note || '',
    reason: update.reason || '',
  }
}

function linesKey(job: Job): string {
  return JSON.stringify((job.lines ?? []).map((line) => [line.name, lineQuantity(line), round2(Number(line.price) || 0)]))
}

/** Light copy of every job's sync-relevant fields, taken before a save. */
export function snapshotForMbSync(data: StoreData): MbSnapshot | null {
  if (!mbSyncOn()) return null
  const snap: MbSnapshot = new Map()
  const photosByJob = new Map<string, string[]>()
  for (const photo of data.photos ?? []) {
    const list = photosByJob.get(photo.jobId) ?? []
    list.push(photo.id)
    photosByJob.set(photo.jobId, list)
  }
  const paidByJob = new Map<string, string[]>()
  for (const payment of data.payments ?? []) {
    if (payment.status !== 'succeeded') continue
    const list = paidByJob.get(payment.jobId) ?? []
    list.push(payment.id)
    paidByJob.set(payment.jobId, list)
  }
  for (const job of data.jobs ?? []) {
    snap.set(job.id, {
      source: job.source,
      status: job.status,
      date: job.date,
      start: job.start,
      end: job.end,
      lines: linesKey(job),
      signed: signedOf(job),
      photos: photosByJob.get(job.id) ?? [],
      paid: paidByJob.get(job.id) ?? [],
      customerUpdate: customerUpdateKey(job),
    })
  }
  return snap
}

function outboxOf(data: StoreData): MbSyncOutboxEntry[] {
  const box = data as MbSyncData
  if (!Array.isArray(box.mbSyncOutbox)) box.mbSyncOutbox = []
  return box.mbSyncOutbox
}

function batchesOf(data: StoreData): PhotoBatch[] {
  const box = data as MbSyncData
  if (!Array.isArray(box.mbSyncPhotoBatches)) box.mbSyncPhotoBatches = []
  return box.mbSyncPhotoBatches
}

function newEventId(): string {
  return `mbs_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`
}

function fingerprint(type: MbSyncType, job: Job, extra: string): string {
  return [type, job.status, job.date, job.start, job.end, linesKey(job), extra].join('|')
}

/** Queue an event unless it repeats the last event queued for the same job with the same content. */
function enqueue(data: StoreData, job: Job, type: MbSyncType, extra: { paymentId?: string; photoIds?: string[]; statusChange?: MbStatusChange } = {}): boolean {
  const outbox = outboxOf(data)
  const extraKey = extra.paymentId ?? (extra.photoIds ? extra.photoIds.slice().sort().join(',') : extra.statusChange ? JSON.stringify(extra.statusChange) + customerUpdateKey(job) : '')
  const print = fingerprint(type, job, extraKey)
  const last = [...outbox].reverse().find((entry) => entry.jobId === job.id)
  if (last && last.fingerprint === print) return false
  outbox.push({
    eventId: newEventId(),
    type,
    jobId: job.id,
    jobNumber: jobPayCode(job),
    occurredAt: new Date().toISOString(),
    status: 'queued',
    attempts: 0,
    lastError: '',
    sentAt: null,
    ...(extra.paymentId ? { paymentId: extra.paymentId } : {}),
    ...(extra.photoIds ? { photoIds: extra.photoIds } : {}),
    ...(extra.statusChange ? { statusChange: extra.statusChange } : {}),
    fingerprint: print,
  })
  if (outbox.length > OUTBOX_LIMIT) outbox.splice(0, outbox.length - OUTBOX_LIMIT)
  return true
}

/**
 * Compare the saved copy with the snapshot and queue Mister Brush events.
 * Returns true when something is waiting to be delivered.
 */
export function collectMbSyncEvents(before: MbSnapshot | null, data: StoreData, now = Date.now()): boolean {
  if (!before || !mbSyncOn()) return false
  let queued = false
  const photosByJob = new Map<string, string[]>()
  for (const photo of data.photos ?? []) {
    const list = photosByJob.get(photo.jobId) ?? []
    list.push(photo.id)
    photosByJob.set(photo.jobId, list)
  }
  for (const job of data.jobs ?? []) {
    if (!isMisterBrushJob(job)) continue
    const prev = before.get(job.id)
    // A job that is new, or that only just became a Mister Brush job, starts from its current state.
    if (!prev || prev.source !== 'mister_brush') continue
    if (prev.status !== job.status) {
      if (job.status === 'on_my_way') queued = enqueue(data, job, 'on_my_way') || queued
      else if (job.status === 'started') queued = enqueue(data, job, 'started') || queued
      else if (job.status === 'cancelled') queued = enqueue(data, job, 'cancelled') || queued
    }
    if ((prev.customerUpdate ?? '') !== customerUpdateKey(job)) {
      queued = enqueue(data, job, 'status_changed', { statusChange: statusChangeOf(job) }) || queued
    }
    if (prev.date !== job.date || prev.start !== job.start || prev.end !== job.end) {
      queued = enqueue(data, job, 'rescheduled') || queued
    }
    if (prev.lines !== linesKey(job)) queued = enqueue(data, job, 'estimate_saved') || queued
    if (!prev.signed && signedOf(job)) queued = enqueue(data, job, 'estimate_signed') || queued
    const paidBefore = new Set(prev.paid)
    for (const payment of data.payments ?? []) {
      if (payment.jobId !== job.id || payment.status !== 'succeeded' || paidBefore.has(payment.id)) continue
      queued = enqueue(data, job, 'payment_received', { paymentId: payment.id }) || queued
    }
    if (prev.status !== job.status && job.status === 'completed') queued = enqueue(data, job, 'completed') || queued
    const photosBefore = new Set(prev.photos)
    const added = (photosByJob.get(job.id) ?? []).filter((id) => !photosBefore.has(id))
    if (added.length) {
      const batches = batchesOf(data)
      const batch = batches.find((entry) => entry.jobId === job.id)
      if (batch) {
        for (const id of added) if (!batch.photoIds.includes(id)) batch.photoIds.push(id)
      } else {
        batches.push({ jobId: job.id, photoIds: added, firstAt: new Date(now).toISOString(), dueAt: now + photoDebounceMs() })
      }
    }
  }
  queued = releaseDuePhotoBatches(data, now) || queued
  return queued || outboxOf(data).some((entry) => entry.status === 'queued')
}

/** Turn photo batches whose 2-minute window has passed into one photos_added event each. */
export function releaseDuePhotoBatches(data: StoreData, now = Date.now()): boolean {
  const box = data as MbSyncData
  if (!Array.isArray(box.mbSyncPhotoBatches) || box.mbSyncPhotoBatches.length === 0) return false
  let queued = false
  const keep: PhotoBatch[] = []
  for (const batch of box.mbSyncPhotoBatches) {
    if (batch.dueAt > now) {
      keep.push(batch)
      continue
    }
    const job = data.jobs.find((entry) => entry.id === batch.jobId)
    if (!job || !isMisterBrushJob(job) || !mbSyncOn()) continue
    const present = new Set((data.photos ?? []).filter((photo) => photo.jobId === job.id).map((photo) => photo.id))
    const ids = batch.photoIds.filter((id) => present.has(id))
    if (!ids.length) continue
    queued = enqueue(data, job, 'photos_added', { photoIds: ids }) || queued
  }
  box.mbSyncPhotoBatches = keep
  return queued
}

export function nextPhotoBatchDue(data: StoreData): number | null {
  const batches = (data as MbSyncData).mbSyncPhotoBatches ?? []
  if (!batches.length) return null
  return Math.min(...batches.map((batch) => batch.dueAt))
}

function publicBase(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.APP_BASE_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || 'https://eas-field-app-pilot.onrender.com'
  return base.replace(/\/+$/, '')
}

const LINK_TTL_SECONDS = 7 * 24 * 60 * 60

function linkSignature(kind: 'photo' | 'invoice', id: string, exp: number, secret: string): string {
  return createHmac('sha256', secret).update(`mb-sync:${kind}:${id}:${exp}`).digest('base64url')
}

export function signedMbLink(kind: 'photo' | 'invoice', id: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): string | null {
  const secret = env.MB_SYNC_WEBHOOK_SECRET?.trim() ?? ''
  if (!secret) return null
  const exp = Math.floor(now / 1000) + LINK_TTL_SECONDS
  const sig = linkSignature(kind, id, exp, secret)
  const path = kind === 'photo' ? 'photo' : 'invoice'
  return `${publicBase(env)}/api/mb-sync/${path}/${encodeURIComponent(id)}?exp=${exp}&sig=${sig}`
}

export function verifyMbLink(kind: 'photo' | 'invoice', id: string, expRaw: unknown, sigRaw: unknown, env: NodeJS.ProcessEnv = process.env, now = Date.now()): boolean {
  const secret = env.MB_SYNC_WEBHOOK_SECRET?.trim() ?? ''
  if (!secret) return false
  const exp = Number(expRaw)
  const sig = typeof sigRaw === 'string' ? sigRaw : ''
  if (!Number.isInteger(exp) || !sig) return false
  if (exp * 1000 < now) return false
  if (exp * 1000 > now + (LINK_TTL_SECONDS + 3600) * 1000) return false
  const expected = Buffer.from(linkSignature(kind, id, exp, secret))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

function paymentView(payment: Payment | undefined) {
  if (!payment) return null
  return { method: payment.method, amount: round2(payment.amount), tip: round2(payment.tip || 0) }
}

/** Build the JSON body for one outbox entry from the current saved data. */
export function buildMbPayload(data: StoreData, entry: MbSyncOutboxEntry, env: NodeJS.ProcessEnv = process.env): MbSyncPayload | null {
  const job = data.jobs.find((item) => item.id === entry.jobId)
  if (!job || !isMisterBrushJob(job)) return null
  const customer = data.customers.find((item) => item.id === job.customerId)
  const lines = job.lines ?? []
  const items = lines
    .filter((line) => (Number(line.price) || 0) >= 0)
    .map((line) => ({ name: line.name, qty: lineQuantity(line), price: round2(Number(line.price) || 0) }))
  const discount = round2(lines.filter((line) => (Number(line.price) || 0) < 0).reduce((sum, line) => sum + Math.abs(lineAmount(line)), 0))
  const succeeded = (data.payments ?? []).filter((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const payment = entry.paymentId
    ? (data.payments ?? []).find((item) => item.id === entry.paymentId)
    : succeeded.at(-1)
  const photos = (data.photos ?? [])
    .filter((photo) => photo.jobId === job.id)
    .map((photo) => ({ kind: photo.kind, url: signedMbLink('photo', photo.id, env) ?? '' }))
    .filter((photo) => photo.url)
  const hasInvoice = (data.invoices ?? []).some((invoice) => invoice.jobId === job.id) || succeeded.length > 0
  return {
    eventId: entry.eventId,
    type: entry.type,
    occurredAt: entry.occurredAt,
    job: {
      number: jobPayCode(job),
      id: job.id,
      date: job.date,
      window: `${job.start}-${job.end}`,
      status: job.status,
    },
    customer: {
      name: customer?.name ?? '',
      phone: customer?.phone ?? '',
      address: customer ? formatAddress(customer) : '',
    },
    items,
    discount,
    total: jobPrice(job),
    payment: paymentView(payment),
    photos,
    invoicePdfUrl: hasInvoice ? signedMbLink('invoice', job.id, env) : null,
    ...(entry.type === 'status_changed' ? { statusChange: entry.statusChange ?? statusChangeOf(job) } : {}),
  }
}

export type MbSyncHost = {
  update: <T>(fn: (data: StoreData) => T | Promise<T>) => Promise<T>
  read: <T>(fn: (data: StoreData) => T) => Promise<T>
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function postOnce(url: string, secret: string, body: MbSyncPayload, fetchImpl: typeof fetch): Promise<{ ok: boolean; error: string }> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(secret ? { authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return { ok: true, error: '' }
    return { ok: false, error: `HTTP ${res.status}` }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 160) : 'send failed' }
  }
}

/**
 * Deliver queued events in order, each with up to 3 tries and backoff.
 * Never throws: failures are written to the outbox for the owner.
 */
export async function deliverMbSync(host: MbSyncHost, fetchImpl: typeof fetch = globalThis.fetch, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.MB_SYNC_WEBHOOK_URL?.trim() ?? ''
  if (!url) return
  const secret = env.MB_SYNC_WEBHOOK_SECRET?.trim() ?? ''
  const delays = retryDelays(env)
  for (let guard = 0; guard < 200; guard += 1) {
    const next = await host.read((data) => {
      const entry = outboxOf(data).find((item) => item.status === 'queued')
      if (!entry) return null
      const payload = buildMbPayload(data, entry, env)
      return { entry: { ...entry }, payload }
    })
    if (!next) return
    let ok = false
    let error = ''
    let attempts = next.entry.attempts
    if (!next.payload) {
      error = 'Job is no longer a Mister Brush job.'
      attempts = MAX_ATTEMPTS
    } else {
      while (attempts < MAX_ATTEMPTS) {
        attempts += 1
        const result = await postOnce(url, secret, next.payload, fetchImpl)
        ok = result.ok
        error = result.error
        if (ok) break
        if (attempts < MAX_ATTEMPTS) await sleep(delays[Math.min(attempts - 1, delays.length - 1)] ?? 0)
      }
    }
    await host.update((data) => {
      const entry = outboxOf(data).find((item) => item.eventId === next.entry.eventId)
      if (!entry) return
      entry.attempts = attempts
      entry.status = ok ? 'sent' : 'failed'
      entry.lastError = ok ? '' : error
      entry.sentAt = ok ? new Date().toISOString() : null
    })
  }
}

/** Owner-only view of the outbox, newest first. */
export function mbSyncLogForOwner(data: StoreData) {
  const rows = ((data as MbSyncData).mbSyncOutbox ?? []).slice().reverse().map((entry) => ({
    eventId: entry.eventId,
    type: entry.type,
    jobNumber: entry.jobNumber,
    occurredAt: entry.occurredAt,
    status: entry.status,
    attempts: entry.attempts,
    lastError: entry.lastError,
    sentAt: entry.sentAt,
  }))
  const waiting = ((data as MbSyncData).mbSyncPhotoBatches ?? []).map((batch) => ({
    jobId: batch.jobId,
    photos: batch.photoIds.length,
    dueAt: new Date(batch.dueAt).toISOString(),
  }))
  return { enabled: mbSyncOn(), events: rows, waitingPhotoBatches: waiting }
}

/** Remove the feed's private log from anything a non-owner can read. */
export function stripMbSync<T extends StoreData>(data: T): T {
  const copy = data as T & MbSyncData & { customerStatusCrmQueue?: unknown; supersededEstimateLinks?: unknown }
  if ('mbSyncOutbox' in copy || 'mbSyncPhotoBatches' in copy || 'customerStatusCrmQueue' in copy || 'supersededEstimateLinks' in copy) {
    const { mbSyncOutbox: _a, mbSyncPhotoBatches: _b, customerStatusCrmQueue: _c, supersededEstimateLinks: _d, ...rest } = copy
    return rest as T
  }
  return data
}
