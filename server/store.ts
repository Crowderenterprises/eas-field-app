import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { cardSurchargeAmount, clampSurchargePercent } from '../shared/billing.ts'
import { BRAND, ZELLE, normalizeZelleSettings } from '../shared/brand.ts'
import { nyDateISO, round2 } from '../shared/format.ts'
import { isDnd, jobMoney } from '../shared/selectors.ts'
import { shiftStore } from '../shared/shift.ts'
import type {
  CatalogItem,
  ChecklistItem,
  Customer,
  Estimate,
  Invoice,
  Job,
  JobLine,
  JobSource,
  JobStatus,
  PayMethod,
  Payment,
  AppUser,
  AuditEntry,
  Role,
  Settings,
  StoreData,
} from '../shared/types.ts'
import { AccessError, authPlan, currentViewer, officeOnly, ownerOnly, ownEstimate, ownJob, ownTech, scopeStore } from './access.ts'
import { googleCalendar, highlevel } from './adapters.ts'
import { customerContactFor, queueCrm } from './crm.ts'
import { crmDryRun } from './crmDryRun.ts'
import { invoicesCsv, jobsCsv, paymentsCsv } from './exportCsv.ts'
import { hashPassword, hashToken, newSessionToken, passwordMatches, passwordNeedsRehash } from './passwords.ts'
import { createStripeTestCheckout, publishableKeyKind, readStripeTestCheckout, stripeKeyKind, stripePlan } from './stripeCheckout.ts'
import { openDatabase, readAppDocument, sanitizeDbError, withLockedDocument, writeAppDocument, type Db } from './postgres.ts'
import { createSeed } from './seed.ts'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const STATUSES: JobStatus[] = ['scheduled', 'on_my_way', 'started', 'completed']
const SOURCES: JobSource[] = ['direct', 'mister_brush']

export function uid(prefix: string): string {
  return `${prefix}_${randomBytes(4).toString('hex')}`
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function cardPercent(data: StoreData): number {
  return clampSurchargePercent(data.settings.cardSurchargePercent)
}

function signedJob(job: Job): boolean {
  return Boolean(job.paySignedAt && job.paySignName && job.paySignDataUrl.startsWith('data:image/'))
}

function requireSigned(job: Job) {
  if (!signedJob(job)) throw new HttpError(400, 'Sign and type your name before paying.')
}

function methodLabel(method: PayMethod): string {
  if (method === 'tap_to_pay') return 'Tap to Pay (test)'
  if (method === 'apple_pay') return 'Apple Pay (test)'
  if (method === 'google_pay') return 'Google Pay (test)'
  if (method === 'zelle') return 'Zelle'
  return 'Card (test)'
}

function issueInvoice(data: StoreData, payment: Payment) {
  if (payment.status !== 'succeeded') return
  if (!Array.isArray(data.invoices)) data.invoices = []
  if (data.invoices.some((row) => row.paymentId === payment.id)) return
  const job = data.jobs.find((entry) => entry.id === payment.jobId)
  const customer = job ? data.customers.find((entry) => entry.id === job.customerId) : undefined
  if (!job || !customer) return
  const dnd = isDnd(job)
  const preview = dnd
    ? `Invoice ${payment.reference} is saved in the app. Mister Brush jobs are do-not-disturb, so it would not be texted or emailed.`
    : `Would be texted and emailed to the customer. Nothing was sent. Questions: ${BRAND.phone} or ${BRAND.email}.`
  const invoice: Invoice = {
    id: uid('inv'),
    jobId: job.id,
    paymentId: payment.id,
    number: `INV-${payment.id.replace('pay_', '').toUpperCase()}`,
    customerName: customer.name,
    lines: job.lines.map((line) => ({ name: line.name, price: line.price })),
    balance: payment.amount,
    surcharge: payment.surcharge,
    surchargePercent: payment.surchargePercent,
    tip: payment.tip,
    total: round2(payment.amount + payment.surcharge + payment.tip),
    method: payment.method,
    last4: payment.last4,
    signatureName: job.paySignName,
    signatureDataUrl: job.paySignDataUrl,
    signedAt: job.paySignedAt,
    delivery: dnd ? 'suppressed' : 'would_send',
    preview,
    createdAt: new Date().toISOString(),
  }
  data.invoices.push(invoice)
  data.activity.push({
    id: uid('act'),
    jobId: job.id,
    text: preview,
    createdAt: invoice.createdAt,
  })
}

function must<T>(value: T | undefined, message: string): T {
  if (!value) throw new HttpError(404, message)
  return value
}

function amountOf(value: unknown, label = 'Amount'): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0 || n > 20000) {
    throw new HttpError(400, `${label} needs to be between $0.01 and $20,000.`)
  }
  return round2(n)
}

function tipOf(value: unknown): number {
  if (value == null || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0 || n > 5000) throw new HttpError(400, 'Tip looks off.')
  return round2(n)
}

function text(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

function checklistFrom(labels: string[]): ChecklistItem[] {
  return labels.map((label, index) => ({ id: `chk_${index}_${randomBytes(2).toString('hex')}`, label, done: false }))
}

function assertBalance(data: StoreData, job: Job, amount: number) {
  const money = jobMoney(data, job)
  if (amount - money.balance > 0.001) {
    throw new HttpError(400, 'That amount is higher than the balance. Put extra in the tip field.')
  }
}

function assertNoCardFields(body: Record<string, unknown>) {
  for (const key of ['number', 'pan', 'cvc', 'cvv', 'cardNumber']) {
    if (key in body && body[key]) throw new HttpError(400, 'Do not send a full card number. This demo only stores a test result.')
  }
}

function ensureCollections(data: StoreData): boolean {
  let changed = false
  if (!Array.isArray(data.crmOutbox)) {
    data.crmOutbox = []
    changed = true
  }
  if (!Array.isArray(data.users)) {
    data.users = []
    changed = true
  }
  if (!Array.isArray(data.sessions)) {
    data.sessions = []
    changed = true
  }
  if (!Array.isArray(data.auditLog)) {
    data.auditLog = []
    changed = true
  }
  if (!Array.isArray(data.calendarOutbox)) {
    data.calendarOutbox = []
    changed = true
  }
  if (!Array.isArray(data.invoices)) {
    data.invoices = []
    changed = true
  }
  if (typeof data.settings.cardSurchargePercent !== 'number') {
    data.settings.cardSurchargePercent = 3
    changed = true
  }
  for (const job of data.jobs) {
    if (typeof job.paySignName !== 'string') {
      job.paySignName = ''
      job.paySignDataUrl = ''
      job.paySignedAt = null
      changed = true
    }
  }
  for (const payment of data.payments) {
    if (typeof payment.surcharge !== 'number') {
      payment.surcharge = 0
      payment.surchargePercent = 0
      changed = true
    }
  }
  return changed
}

function withoutSecrets(data: StoreData): StoreData {
  const viewer = currentViewer()
  return {
    ...data,
    users: [],
    sessions: [],
    auditLog: !viewer || viewer.role === 'owner' ? (data.auditLog ?? []) : [],
  }
}

function audit(data: StoreData, action: AuditEntry['action'], detail: string) {
  if (!Array.isArray(data.auditLog)) data.auditLog = []
  const viewer = currentViewer()
  data.auditLog.push({
    id: uid('aud'),
    at: new Date().toISOString(),
    actor: viewer?.name ?? 'Sample demo',
    role: viewer?.role ?? 'demo',
    action,
    detail,
  })
}

async function noteCalendar(data: StoreData, job: { id: string; date: string; start: string; end: string; customerId: string }, action: 'create' | 'update') {
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  const title = customer?.name ?? 'Job'
  await googleCalendar.upsertJobEvent({ jobId: job.id, title, date: job.date, start: job.start, end: job.end })
  if (!Array.isArray(data.calendarOutbox)) data.calendarOutbox = []
  data.calendarOutbox.push({
    id: uid('cal'),
    jobId: job.id,
    action,
    title,
    date: job.date,
    start: job.start,
    end: job.end,
    mode: 'dry_run',
    createdAt: new Date().toISOString(),
  })
}

export class Store {
  private data: StoreData
  private queue: Promise<unknown> = Promise.resolve()
  private backend: 'file' | 'postgres'
  private db: Db | null

  constructor(private file: string, options?: { data?: StoreData; backend?: 'file' | 'postgres'; db?: Db | null }) {
    this.backend = options?.backend ?? 'file'
    this.db = options?.db ?? null
    if (options?.data) {
      this.data = options.data
      ensureCollections(this.data)
    } else if (this.backend === 'postgres') {
      this.data = createSeed(nyDateISO())
    } else {
      this.data = this.load()
    }
  }

  static async open(file: string): Promise<Store> {
    const url = process.env.DATABASE_URL
    if (!url) return new Store(file)
    const db = await openDatabase(url)
    try {
      const loaded = await readAppDocument(db)
      if (!loaded) {
        const store = new Store(file, { backend: 'postgres', db })
        await store.persist(store.data)
        return store
      }
      const added = ensureCollections(loaded)
      const zelleChanged = loaded.settings ? normalizeZelleSettings(loaded.settings) : false
      const shifted = shiftStore(loaded, nyDateISO())
      const store = new Store(file, { data: loaded, backend: 'postgres', db })
      if (added || zelleChanged || shifted) await store.persist(store.data)
      return store
    } catch (error) {
      await db.end().catch(() => undefined)
      throw sanitizeDbError(error)
    }
  }

  private load(): StoreData {
    if (!existsSync(this.file)) {
      const seeded = createSeed(nyDateISO())
      this.writeFile(seeded)
      return seeded
    }
    const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as StoreData
    const added = ensureCollections(parsed)
    const zelleChanged = parsed.settings ? normalizeZelleSettings(parsed.settings) : false
    const shifted = shiftStore(parsed, nyDateISO())
    if (added || zelleChanged || shifted) this.writeFile(parsed)
    return parsed
  }

  private writeFile(data: StoreData) {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data))
    renameSync(tmp, this.file)
  }

  async close() {
    if (this.db) await this.db.end()
    this.db = null
  }

  private async persist(data: StoreData) {
    if (this.backend === 'postgres') {
      if (!this.db) throw new Error('Could not use the database. The connection is missing.')
      await writeAppDocument(this.db, data)
      return
    }
    this.writeFile(data)
  }

  private async update<T>(fn: (data: StoreData) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.backend === 'postgres') {
        if (!this.db) throw new Error('Could not use the database. The connection is missing.')
        return withLockedDocument(this.db, async (loaded) => {
          const data = loaded ?? this.data
          ensureCollections(data)
          shiftStore(data, nyDateISO())
          const result = await fn(data)
          this.data = data
          return { data, result }
        })
      }
      shiftStore(this.data, nyDateISO())
      const result = await fn(this.data)
      await this.persist(this.data)
      return result
    })
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  private async read<T>(fn: (data: StoreData) => T): Promise<T> {
    const task = this.queue.then(async () => {
      if (this.backend === 'postgres' && this.db) {
        const loaded = await readAppDocument(this.db)
        if (loaded) {
          ensureCollections(loaded)
          this.data = loaded
        }
      }
      if (shiftStore(this.data, nyDateISO())) await this.persist(this.data)
      return fn(this.data)
    })
    this.queue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  bootstrap() {
    return this.read((data) => {
      const viewer = currentViewer()
      const source = viewer ? scopeStore(data, viewer) : data
      return {
        ...clone(withoutSecrets(source)),
        today: nyDateISO(),
        now: new Date().toISOString(),
      }
    })
  }

  reset() {
    officeOnly()
    return this.update((data) => {
      const users = data.users ?? []
      const sessions = data.sessions ?? []
      const seeded = createSeed(nyDateISO())
      for (const key of Object.keys(data)) delete (data as Record<string, unknown>)[key]
      Object.assign(data, seeded, { users, sessions })
      this.data = data
      return { ok: true as const }
    })
  }

  async createCustomer(input: Partial<Customer>) {
    const name = text(input.name, 80)
    if (!name) throw new HttpError(400, 'Customer name is required.')
    const email = text(input.email, 120)
    if (email && !email.endsWith('@example.com')) {
      throw new HttpError(400, 'Use a sample email ending in @example.com. This demo does not store real customer emails.')
    }
    officeOnly()
    return this.update((data) => {
      const customer: Customer = {
        id: uid('cust'),
        name,
        phone: text(input.phone, 30) || '(404) 555-0100',
        email,
        line1: text(input.line1, 120) || 'Sample address',
        city: text(input.city, 60) || 'Atlanta',
        state: 'GA',
        zip: text(input.zip, 10) || '30303',
        neighborhood: text(input.neighborhood, 60) || 'Atlanta',
        lat: Number.isFinite(Number(input.lat)) ? Number(input.lat) : 33.755,
        lng: Number.isFinite(Number(input.lng)) ? Number(input.lng) : -84.39,
        notes: 'Sample customer. Not a real account.',
      }
      data.customers.push(customer)
      return clone(customer)
    })
  }

  async saveCatalog(input: Partial<CatalogItem> & { id?: string }) {
    officeOnly()
    const name = text(input.name, 80)
    if (!name) throw new HttpError(400, 'Service name is required.')
    const price = amountOf(input.price ?? 0, 'Price')
    const checklist = Array.isArray(input.checklist)
      ? input.checklist.map((line) => text(line, 80)).filter(Boolean).slice(0, 12)
      : ['Walk the job', 'Before and after photos', 'Customer walkthrough']
    officeOnly()
    return this.update((data) => {
      if (input.id) {
        const item = must(data.catalog.find((entry) => entry.id === input.id), 'Service not found.')
        item.name = name
        item.category = text(input.category, 40) || item.category
        item.description = text(input.description, 180)
        const previous = item.price
        item.price = price
        item.checklist = checklist
        if (typeof input.active === 'boolean') item.active = input.active
        if (previous !== price) audit(data, 'price_change', `Catalog price for ${item.name} changed from $${previous.toFixed(2)} to $${price.toFixed(2)}.`)
        return clone(item)
      }
      const item: CatalogItem = {
        id: uid('cat'),
        name,
        category: text(input.category, 40) || 'General',
        description: text(input.description, 180) || 'Sample price.',
        price,
        checklist,
        active: true,
      }
      data.catalog.push(item)
      return clone(item)
    })
  }

  async saveTech(id: string, input: { commissionPercent?: number }) {
    const percent = Number(input.commissionPercent)
    if (!Number.isFinite(percent) || percent < 0 || percent > 80) {
      throw new HttpError(400, 'Commission needs to be between 0% and 80%.')
    }
    officeOnly()
    return this.update((data) => {
      const tech = must(data.techs.find((entry) => entry.id === id), 'Technician not found.')
      tech.commissionRate = round2(percent / 100)
      return clone(tech)
    })
  }

  async saveSettings(input: Partial<Settings>) {
    const reviewUrl = input.reviewUrl == null ? undefined : text(input.reviewUrl, 200)
    if (reviewUrl && !/^https:\/\//.test(reviewUrl)) throw new HttpError(400, 'Review link needs to start with https://')
    let split: number | undefined
    if (input.misterBrushSplit != null) {
      split = Number(input.misterBrushSplit)
      if (!Number.isFinite(split) || split < 0 || split > 1) throw new HttpError(400, 'Split needs to be between 0 and 1.')
      split = round2(split)
    }
    officeOnly()
    return this.update((data) => {
      if (typeof input.collectOnSite === 'boolean') data.settings.collectOnSite = input.collectOnSite
      if (input.zelleName != null) data.settings.zelleName = text(input.zelleName, 80) || ZELLE.name
      if (input.zelleContact != null) {
        const contact = text(input.zelleContact, 80)
        if (contact.includes('@')) throw new HttpError(400, 'Use the Zelle tag, not an email.')
        data.settings.zelleContact = contact || ZELLE.tag
      }
      if (input.zelleMemo != null) data.settings.zelleMemo = text(input.zelleMemo, 240)
      normalizeZelleSettings(data.settings)
      if (reviewUrl !== undefined) data.settings.reviewUrl = reviewUrl
      if (split !== undefined) data.settings.misterBrushSplit = split
      if (input.cardSurchargePercent != null) {
        const percent = Number(input.cardSurchargePercent)
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
          throw new HttpError(400, 'Card surcharge needs to be between 0% and 100%.')
        }
        const next = clampSurchargePercent(percent)
        if (next !== data.settings.cardSurchargePercent) {
          audit(data, 'price_change', `Card surcharge changed from ${data.settings.cardSurchargePercent}% to ${next}%.`)
        }
        data.settings.cardSurchargePercent = next
      }
      return clone(data.settings)
    })
  }

  private jobFrom(data: StoreData, input: Record<string, unknown>, existing?: Job): Job {
    const customerId = text(input.customerId ?? existing?.customerId, 40)
    must(data.customers.find((c) => c.id === customerId), 'Pick a customer.')
    const techIdRaw = input.techId === undefined ? existing?.techId ?? null : input.techId
    const techId = techIdRaw ? text(techIdRaw, 40) : null
    if (techId) must(data.techs.find((t) => t.id === techId), 'Pick a technician.')
    const date = text(input.date ?? existing?.date, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Pick a date.')
    const start = text(input.start ?? existing?.start, 5)
    const end = text(input.end ?? existing?.end, 5)
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) throw new HttpError(400, 'Pick a start and end time.')
    const status = text(input.status ?? existing?.status ?? 'scheduled', 20) as JobStatus
    if (!STATUSES.includes(status)) throw new HttpError(400, 'That status is not used.')
    const source = text(input.source ?? existing?.source ?? 'direct', 20) as JobSource
    if (!SOURCES.includes(source)) throw new HttpError(400, 'Job source needs to be Express Air or Mister Brush.')
    const catalogIds = Array.isArray(input.catalogIds) ? input.catalogIds.map((id) => String(id)) : null
    let lines = existing?.lines ?? []
    if (catalogIds) {
      if (catalogIds.length === 0) throw new HttpError(400, 'Pick at least one service.')
      lines = catalogIds.map((catalogId) => {
        const kept = existing?.lines.find((line) => line.catalogId === catalogId)
        if (kept) return kept
        const item = must(data.catalog.find((entry) => entry.id === catalogId), 'That service is not in the catalog.')
        const line: JobLine = {
          id: uid('line'),
          catalogId,
          name: item.name,
          price: item.price,
          checklist: checklistFrom(item.checklist),
        }
        return line
      })
    }
    if (Array.isArray(input.lines)) {
      lines = (input.lines as { id?: string; name?: string; price?: number; catalogId?: string | null }[]).map((line) => {
        const previous = existing?.lines.find((item) => item.id === line.id)
        const price = amountOf(line.price, 'Line price')
        return {
          id: previous?.id ?? uid('line'),
          catalogId: previous?.catalogId ?? (line.catalogId ? String(line.catalogId) : null),
          name: text(line.name, 80) || previous?.name || 'Service',
          price,
          checklist: previous?.checklist ?? checklistFrom(['Walk the job', 'Before and after photos', 'Customer walkthrough']),
        }
      })
      if (lines.length === 0) throw new HttpError(400, 'Pick at least one service.')
    }
    if (lines.length === 0) throw new HttpError(400, 'Pick at least one service.')
    return {
      id: existing?.id ?? uid('job'),
      customerId,
      techId,
      date,
      start,
      end,
      status,
      source,
      lines,
      customerNotes: input.customerNotes === undefined ? existing?.customerNotes ?? '' : text(input.customerNotes, 500),
      officeNotes: input.officeNotes === undefined ? existing?.officeNotes ?? '' : text(input.officeNotes, 500),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      paySignName: existing?.paySignName ?? '',
      paySignDataUrl: existing?.paySignDataUrl ?? '',
      paySignedAt: existing?.paySignedAt ?? null,
    }
  }

  async createJob(input: Record<string, unknown>) {
    officeOnly()
    return this.update(async (data) => {
      const job = this.jobFrom(data, input)
      data.jobs.push(job)
      const customer = data.customers.find((c) => c.id === job.customerId)
      await highlevel.pushContact({ name: customer?.name ?? '', phone: customer?.phone ?? '' })
      await noteCalendar(data, job, 'create')
      data.activity.push({ id: uid('act'), jobId: job.id, text: 'Job created in the demo. Calendar stayed in dry-run. Nothing was written to Google.', createdAt: new Date().toISOString() })
      return clone(job)
    })
  }

  async updateJob(id: string, input: Record<string, unknown>) {
    officeOnly()
    return this.update(async (data) => {
      const index = data.jobs.findIndex((job) => job.id === id)
      if (index < 0) throw new HttpError(404, 'Job not found.')
      const before = data.jobs[index]
      const previousPrice = before.lines.reduce((sum, line) => sum + line.price, 0)
      const job = this.jobFrom(data, input, before)
      data.jobs[index] = job
      const nextPrice = job.lines.reduce((sum, line) => sum + line.price, 0)
      if (previousPrice !== nextPrice) audit(data, 'price_change', `Job ${job.id} price changed from $${previousPrice.toFixed(2)} to $${nextPrice.toFixed(2)}.`)
      await noteCalendar(data, job, 'update')
      return clone(job)
    })
  }

  async deleteJob(id: string) {
    officeOnly()
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      data.jobs = data.jobs.filter((entry) => entry.id !== id)
      data.payments = data.payments.filter((entry) => entry.jobId !== id)
      data.links = data.links.filter((entry) => entry.jobId !== id)
      data.messages = data.messages.filter((entry) => entry.jobId !== id)
      data.photos = data.photos.filter((entry) => entry.jobId !== id)
      data.reviews = data.reviews.filter((entry) => entry.jobId !== id)
      for (const estimate of data.estimates) if (estimate.jobId === id) estimate.jobId = null
      data.activity.push({ id: uid('act'), jobId: null, text: `Removed sample job ${job.id}.`, createdAt: new Date().toISOString() })
      return { ok: true as const }
    })
  }

  async setStatus(id: string, status: JobStatus) {
    if (!STATUSES.includes(status)) throw new HttpError(400, 'That status is not used.')
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      job.status = status
      const note = status === 'on_my_way' ? 'Status set to On my way. No text was sent.' : `Status set to ${status.replaceAll('_', ' ')}.`
      data.activity.push({ id: uid('act'), jobId: id, text: note, createdAt: new Date().toISOString() })
      if (status === 'completed') {
        await queueCrm(data, {
          kind: 'job_completed',
          jobId: id,
          summary: 'Job marked completed.',
          customerContact: customerContactFor(job),
        })
      }
      return clone(job)
    })
  }

  async setCheck(id: string, lineId: string, itemId: string, done: boolean) {
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const line = must(job.lines.find((entry) => entry.id === lineId), 'Service line not found.')
      const item = must(line.checklist.find((entry) => entry.id === itemId), 'Checklist item not found.')
      item.done = done
      return clone(job)
    })
  }

  async addPhoto(id: string, input: { kind?: string; label?: string; dataUrl?: string }) {
    const kind: 'before' | 'after' = input.kind === 'after' ? 'after' : input.kind === 'before' ? 'before' : (() => { throw new HttpError(400, 'Photo needs a before or after label.') })()
    const dataUrl = String(input.dataUrl ?? '')
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl) || dataUrl.length > 1_800_000) {
      throw new HttpError(400, 'Photo needs to be a small JPEG.')
    }
    return this.update((data) => {
      must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const photo = {
        id: uid('photo'),
        jobId: id,
        kind,
        label: text(input.label, 40) || (kind === 'before' ? 'Before' : 'After'),
        dataUrl,
        createdAt: new Date().toISOString(),
      }
      data.photos.push(photo)
      return clone(photo)
    })
  }

  async recordTap(id: string, input: { amount?: number; tip?: number; outcome?: string }) {
    const outcome = input.outcome === 'declined' ? 'declined' : 'succeeded'
    const tip = tipOf(input.tip)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const amount = input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount)
      if (outcome === 'succeeded') assertBalance(data, job, amount)
      const reference = `TEST-${outcome === 'succeeded' ? 'TAP' : 'DECLINE'}-${uid('x').slice(-4).toUpperCase()}`
      const percent = cardPercent(data)
      const charged = outcome === 'succeeded' ? amount : 0
      const payment = {
        id: uid('pay'),
        jobId: id,
        method: 'tap_to_pay' as const,
        status: outcome === 'succeeded' ? 'succeeded' as const : 'failed' as const,
        amount: charged,
        tip: outcome === 'succeeded' ? tip : 0,
        surcharge: outcome === 'succeeded' ? cardSurchargeAmount(charged, percent) : 0,
        surchargePercent: outcome === 'succeeded' ? percent : 0,
        reference,
        brand: outcome === 'succeeded' ? 'Visa' : '',
        last4: outcome === 'succeeded' ? '4242' : '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      }
      data.payments.push(payment)
      if (outcome === 'succeeded') {
        issueInvoice(data, payment)
        audit(data, 'payment', `Tap to Pay test payment ${payment.reference} recorded for $${payment.amount.toFixed(2)}.`)
      }
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: outcome === 'succeeded' ? `Tap to Pay practice success ${reference}. No card was charged.` : `Tap to Pay practice decline ${reference}. No card was charged.`,
        createdAt: new Date().toISOString(),
      })
      if (outcome === 'succeeded') {
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: id,
          summary: `Test Tap to Pay recorded for $${payment.amount.toFixed(2)}. No card was charged.`,
          customerContact: customerContactFor(job),
        })
      }
      return { payment: clone(payment), money: jobMoney(data, job) }
    })
  }

  async recordZelle(id: string, input: { amount?: number; tip?: number }) {
    const tip = tipOf(input.tip)
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      if (data.payments.some((p) => p.jobId === id && p.status === 'pending')) {
        throw new HttpError(400, 'A Zelle payment is already waiting on the office.')
      }
      const amount = input.amount == null ? jobMoney(data, job).balance : amountOf(input.amount)
      assertBalance(data, job, amount)
      const payment = {
        id: uid('pay'),
        jobId: id,
        method: 'zelle' as const,
        status: 'pending' as const,
        amount,
        tip,
        surcharge: 0,
        surchargePercent: 0,
        reference: `TEST-ZELLE-${uid('x').slice(-4).toUpperCase()}`,
        brand: 'Zelle',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      }
      data.payments.push(payment)
      audit(data, 'payment', `Zelle ${payment.reference} marked pending for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: id,
        text: 'Zelle marked pending. The office still needs to check the bank.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: id,
        summary: `Zelle for $${payment.amount.toFixed(2)} is pending. The office has not confirmed the deposit.`,
        customerContact: customerContactFor(job),
      })
      return { payment: clone(payment), money: jobMoney(data, job) }
    })
  }

  async resolvePayment(paymentId: string, action: 'confirm' | 'clear') {
    if (action === 'confirm') ownerOnly()
    else officeOnly()
    return this.update(async (data) => {
      const payment = must(data.payments.find((entry) => entry.id === paymentId), 'Payment not found.')
      if (payment.status !== 'pending') throw new HttpError(400, 'That payment is not waiting on the bank.')
      if (action === 'confirm') {
        payment.status = 'succeeded'
        payment.confirmedAt = new Date().toISOString()
        data.activity.push({
          id: uid('act'),
          jobId: payment.jobId,
          text: 'Office confirmed the Zelle deposit against the bank. Sample only.',
          createdAt: new Date().toISOString(),
        })
        const job = data.jobs.find((entry) => entry.id === payment.jobId)
        issueInvoice(data, payment)
        audit(data, 'zelle_confirm', `Zelle ${payment.reference} confirmed for $${payment.amount.toFixed(2)}.`)
        await queueCrm(data, {
          kind: 'payment_recorded',
          jobId: payment.jobId,
          summary: 'Office confirmed the Zelle deposit. The bank check stays in this app until the CRM is connected.',
          customerContact: customerContactFor(job),
        })
      } else {
        payment.status = 'failed'
        data.activity.push({
          id: uid('act'),
          jobId: payment.jobId,
          text: 'Zelle hold cleared. It was not marked paid.',
          createdAt: new Date().toISOString(),
        })
      }
      const job = must(data.jobs.find((entry) => entry.id === payment.jobId), 'Job not found.')
      return { payment: clone(payment), money: jobMoney(data, job) }
    })
  }

  async ensureLink(id: string) {
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === id), 'Job not found.')
      ownJob(data, id)
      const balance = jobMoney(data, job).balance
      if (balance <= 0) throw new HttpError(400, 'This job is already paid.')
      let link = data.links.find((entry) => entry.jobId === id)
      if (!link) {
        link = { token: uid('pay'), jobId: id, amount: balance, createdAt: new Date().toISOString(), sentVia: null, sentAt: null }
        data.links.push(link)
      } else {
        link.amount = balance
      }
      await highlevel.createPaymentLink({ jobId: id, amount: balance })
      return clone(link)
    })
  }

  async markLinkSent(token: string, via: 'sms' | 'email') {
    if (via !== 'sms' && via !== 'email') throw new HttpError(400, 'Choose text or email.')
    return this.update(async (data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'Pay link not found.')
      const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
      ownJob(data, job.id)
      if (isDnd(job)) {
        throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No text or email is sent to this customer.')
      }
      link.sentVia = via
      link.sentAt = new Date().toISOString()
      await highlevel.createInvoice({ jobId: job.id, amount: link.amount })
      data.activity.push({
        id: uid('act'),
        jobId: job.id,
        text: via === 'sms' ? 'Test pay link recorded as a text. Nothing was actually sent.' : 'Test pay link recorded as an email. Nothing was actually sent.',
        createdAt: new Date().toISOString(),
      })
      return clone(link)
    })
  }

  payView(token: string) {
    return this.read((data) => this.publicPay(data, token))
  }

  async signPay(token: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (!signatureName) throw new HttpError(400, 'Type your name before paying.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    return this.update((data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
      const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
      job.paySignName = signatureName
      job.paySignDataUrl = signatureDataUrl
      job.paySignedAt = new Date().toISOString()
      data.activity.push({
        id: uid('act'),
        jobId: job.id,
        text: `Customer signed the pay page as ${signatureName}.`,
        createdAt: job.paySignedAt,
      })
      return this.publicPay(data, token)
    })
  }

  invoiceForToken(token: string) {
    return this.read((data) => {
      const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
      const invoice = [...(data.invoices ?? [])].reverse().find((entry) => entry.jobId === link.jobId)
      if (!invoice) throw new HttpError(404, 'No invoice is ready for this job yet.')
      return this.invoiceView(data, invoice)
    })
  }

  invoiceById(id: string) {
    return this.read((data) => {
      const invoice = must((data.invoices ?? []).find((entry) => entry.id === id), 'Invoice not found.')
      const job = must(data.jobs.find((entry) => entry.id === invoice.jobId), 'Job not found.')
      ownJob(data, job.id)
      return this.invoiceView(data, invoice)
    })
  }

  private invoiceView(data: StoreData, invoice: Invoice) {
    return {
      ...clone(invoice),
      photos: data.photos.filter((photo) => photo.jobId === invoice.jobId).map((photo) => ({
        id: photo.id,
        kind: photo.kind,
        label: photo.label,
        dataUrl: photo.dataUrl,
      })),
      methodLabel: methodLabel(invoice.method),
      phone: BRAND.phone,
      email: BRAND.email,
      business: BRAND.name,
      legalName: BRAND.legalName,
    }
  }

  async payToken(token: string, body: Record<string, unknown>) {
    assertNoCardFields(body)
    const method = body.method
    if (method !== 'card' && method !== 'apple_pay' && method !== 'google_pay' && method !== 'zelle') {
      throw new HttpError(400, 'Choose card, Apple Pay, Google Pay, or Zelle.')
    }
    if (method === 'zelle') return this.payLinkZelle(token, body.tip)
    const outcome = body.outcome === 'failed' ? 'failed' : 'succeeded'
    const tip = tipOf(body.tip)
    const last4 = method === 'card' && /^\d{4}$/.test(String(body.last4 ?? '')) ? String(body.last4) : ''
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requireSigned(job)
      if (view.held) throw new HttpError(409, 'A Zelle payment is waiting on the office. This link is paused.')
      if (view.balance <= 0) return { alreadyPaid: true as const, view }
      if (outcome === 'failed') {
        data.payments.push({
          id: uid('pay'),
          jobId: view.jobId,
          method,
          status: 'failed',
          amount: 0,
          tip: 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: `TEST-DECLINE-${uid('x').slice(-4).toUpperCase()}`,
          brand: '',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: null,
        })
        data.activity.push({ id: uid('act'), jobId: view.jobId, text: 'Customer pay page practice decline. No card was charged.', createdAt: new Date().toISOString() })
        return { alreadyPaid: false as const, paid: false as const, view: this.publicPay(data, token) }
      }
      const brands: Record<string, string> = { card: 'Visa', apple_pay: 'Apple Pay', google_pay: 'Google Pay' }
      const percent = cardPercent(data)
      const payment: Payment = {
        id: uid('pay'),
        jobId: view.jobId,
        method: method as PayMethod,
        status: 'succeeded',
        amount: view.balance,
        tip,
        surcharge: cardSurchargeAmount(view.balance, percent),
        surchargePercent: percent,
        reference: `TEST-LINK-${uid('x').slice(-4).toUpperCase()}`,
        brand: brands[method] ?? 'Card',
        last4,
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      }
      data.payments.push(payment)
      issueInvoice(data, payment)
      audit(data, 'payment', `Pay link test payment ${payment.reference} recorded for $${payment.amount.toFixed(2)}.`)
      data.activity.push({ id: uid('act'), jobId: view.jobId, text: 'Customer paid on the TEST pay page. No live charge was made.', createdAt: new Date().toISOString() })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: view.jobId,
        summary: `Test ${method.replaceAll('_', ' ')} payment recorded on the pay link. No live charge was made.`,
        customerContact: customerContactFor(job),
      })
      return { alreadyPaid: false as const, paid: true as const, view: this.publicPay(data, token) }
    })
  }

  private async payLinkZelle(token: string, tipInput: unknown) {
    const tip = tipOf(tipInput)
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requireSigned(job)
      if (view.held) throw new HttpError(409, 'A Zelle payment is waiting on the office. This link is paused.')
      if (view.balance <= 0) return { alreadyPaid: true as const, paid: false as const, view }
      const payment = {
        id: uid('pay'),
        jobId: view.jobId,
        method: 'zelle' as const,
        status: 'pending' as const,
        amount: view.balance,
        tip,
        surcharge: 0,
        surchargePercent: 0,
        reference: `ZELLE-${uid('x').slice(-4).toUpperCase()}`,
        brand: 'Zelle',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      }
      data.payments.push(payment)
      audit(data, 'payment', `Zelle ${payment.reference} marked pending from the pay link for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: view.jobId,
        text: 'Customer marked a Zelle from the pay link. The office still needs to check the bank. Nothing was texted.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: view.jobId,
        summary: `Zelle for $${round2(view.balance + tip).toFixed(2)} is pending from the pay link. The office has not confirmed the deposit.`,
        customerContact: customerContactFor(job),
      })
      return { alreadyPaid: false as const, paid: false as const, view: this.publicPay(data, token) }
    })
  }

  private publicPay(data: StoreData, token: string) {
    const link = must(data.links.find((entry) => entry.token === token), 'This pay link is not in the sample data.')
    const job = must(data.jobs.find((entry) => entry.id === link.jobId), 'Job not found.')
    const customer = must(data.customers.find((entry) => entry.id === job.customerId), 'Customer not found.')
    const money = jobMoney(data, job)
    const zelle = { ...data.settings }
    normalizeZelleSettings(zelle)
    return {
      testMode: true as const,
      token,
      jobId: job.id,
      customerName: customer.name,
      address: `${customer.line1}, ${customer.city}`,
      services: job.lines.map((line) => ({ name: line.name, price: line.price })),
      date: job.date,
      ...money,
      held: data.payments.some((payment) => payment.jobId === job.id && payment.status === 'pending'),
      signed: signedJob(job),
      signatureName: job.paySignName,
      surchargePercent: cardPercent(data),
      invoiceId: [...(data.invoices ?? [])].reverse().find((entry) => entry.jobId === job.id)?.id ?? null,
      business: BRAND.name,
      legalName: BRAND.legalName,
      phone: BRAND.phone,
      email: BRAND.email,
      tagline: BRAND.tagline,
      stripe: stripePlan(),
      zelle: { name: zelle.zelleName, tag: zelle.zelleContact, memo: zelle.zelleMemo },
    }
  }

  async startCheckout(token: string, tipInput: unknown, origin: string) {
    const kind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    const publishable = publishableKeyKind(process.env.STRIPE_PUBLISHABLE_KEY)
    if (kind === 'live' || kind === 'invalid' || publishable === 'live' || publishable === 'invalid') {
      throw new HttpError(400, 'This build only accepts a Stripe test key. No charge was made.')
    }
    if (!/^https?:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new HttpError(400, 'Could not build the return link.')
    const tip = tipOf(tipInput)
    const view = await this.payView(token)
    if (!view.signed) throw new HttpError(400, 'Sign and type your name before paying.')
    if (stripePlan().mode !== 'stripe_test') throw new HttpError(503, 'Stripe test mode is not connected. Use the test buttons on this page.')
    if (view.held) throw new HttpError(409, 'A Zelle payment is waiting on the office. This link is paused.')
    if (view.balance <= 0) return { alreadyPaid: true as const, view }
    const surcharge = cardSurchargeAmount(view.balance, view.surchargePercent)
    const lines = [{ name: 'Express Air Solutions', amountCents: Math.round(view.balance * 100) }]
    if (surcharge > 0) lines.push({ name: 'Card surcharge', amountCents: Math.round(surcharge * 100) })
    if (tip > 0) lines.push({ name: 'Tip', amountCents: Math.round(tip * 100) })
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const started = await createStripeTestCheckout({
      secret,
      token,
      jobId: view.jobId,
      lines,
      successUrl: `${origin}/pay/${encodeURIComponent(token)}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/pay/${encodeURIComponent(token)}?checkout=cancel`,
    })
    if (!started.ok) {
      const message = started.reason === 'amount'
        ? 'Stripe test checkout needs at least $0.50. Nothing was charged.'
        : started.reason === 'live_key' || started.reason === 'live_session'
          ? 'This build only accepts a Stripe test key. No charge was made.'
          : 'Stripe test checkout did not start. Nothing was charged.'
      throw new HttpError(started.reason === 'amount' ? 400 : 502, message)
    }
    return { url: started.url }
  }

  async completeCheckout(token: string, sessionId: string) {
    const kind = stripeKeyKind(process.env.STRIPE_SECRET_KEY)
    if (kind === 'live' || kind === 'invalid') throw new HttpError(400, 'This build only accepts a Stripe test key. No charge was made.')
    if (kind !== 'test') throw new HttpError(503, 'Stripe test mode is not connected.')
    const secret = process.env.STRIPE_SECRET_KEY ?? ''
    const read = await readStripeTestCheckout({ secret, sessionId, token })
    if (!read.ok) {
      if (read.reason === 'unpaid') return { paid: false as const, view: await this.payView(token) }
      const message = read.reason === 'live_key' || read.reason === 'live_session'
        ? 'A live Stripe session cannot be recorded. No charge was kept.'
        : 'That Stripe test checkout could not be confirmed. Nothing was recorded as paid.'
      throw new HttpError(400, message)
    }
    return this.recordCheckout(token, sessionId, read.amountCents, read.wallet, read.last4, read.brand)
  }

  async recordStripeWebhook(event: unknown) {
    const body = event as {
      type?: string
      livemode?: boolean
      data?: { object?: { id?: string; livemode?: boolean; payment_status?: string; amount_total?: number; client_reference_id?: string; metadata?: { payToken?: string } } }
    }
    if (body.livemode === true || body.data?.object?.livemode === true) {
      return { ignored: true as const, reason: 'live' }
    }
    if (body.type !== 'checkout.session.completed') return { ignored: true as const }
    const session = body.data?.object
    if (!session || session.payment_status !== 'paid') return { ignored: true as const, reason: 'unpaid' }
    const token = session.metadata?.payToken || session.client_reference_id || ''
    const sessionId = session.id ?? ''
    const amountCents = session.amount_total
    if (!token || !sessionId.startsWith('cs_test_') || typeof amountCents !== 'number' || !Number.isInteger(amountCents)) {
      throw new HttpError(400, 'That Stripe test checkout could not be confirmed. Nothing was recorded as paid.')
    }
    return this.recordCheckout(token, sessionId, amountCents, 'card', '', 'Card')
  }

  private async recordCheckout(
    token: string,
    sessionId: string,
    amountCents: number,
    wallet: PayMethod,
    last4: string,
    brand: string,
  ) {
    return this.update(async (data) => {
      const view = this.publicPay(data, token)
      const job = must(data.jobs.find((entry) => entry.id === view.jobId), 'Job not found.')
      requireSigned(job)
      const existing = data.payments.find((entry) => entry.reference === sessionId)
      if (existing) return { paid: existing.status === 'succeeded', view: this.publicPay(data, token) }
      if (view.balance <= 0) return { paid: true as const, view }
      const percent = cardPercent(data)
      const surcharge = cardSurchargeAmount(view.balance, percent)
      const total = round2(amountCents / 100)
      if (total + 0.001 < round2(view.balance + surcharge)) throw new HttpError(400, 'That checkout does not cover this job.')
      const tip = round2(total - view.balance - surcharge)
      if (tip < 0 || tip > 5000) throw new HttpError(400, 'That checkout amount does not match this job.')
      const brands: Record<string, string> = { card: 'Visa', apple_pay: 'Apple Pay', google_pay: 'Google Pay' }
      const payment: Payment = {
        id: uid('pay'),
        jobId: view.jobId,
        method: wallet === 'apple_pay' || wallet === 'google_pay' ? wallet : 'card',
        status: 'succeeded',
        amount: view.balance,
        tip,
        surcharge,
        surchargePercent: percent,
        reference: sessionId,
        brand: brands[wallet] ?? brand,
        last4,
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      }
      data.payments.push(payment)
      issueInvoice(data, payment)
      audit(data, 'payment', `Stripe test checkout ${payment.reference} recorded for $${payment.amount.toFixed(2)}.`)
      data.activity.push({
        id: uid('act'),
        jobId: view.jobId,
        text: 'Customer paid on the Stripe TEST checkout. No live charge was made.',
        createdAt: new Date().toISOString(),
      })
      await queueCrm(data, {
        kind: 'payment_recorded',
        jobId: view.jobId,
        summary: 'Stripe test checkout recorded on the pay link. No live charge was made.',
        customerContact: customerContactFor(job),
      })
      return { paid: true as const, view: this.publicPay(data, token) }
    })
  }

  async clock(techId: string, action: 'in' | 'out') {
    ownTech(techId)
    return this.update((data) => {
      must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      const open = data.timeEntries.find((entry) => entry.techId === techId && entry.outAt === null)
      if (action === 'in') {
        if (open) return clone(open)
        const entry = { id: uid('time'), techId, inAt: new Date().toISOString(), outAt: null }
        data.timeEntries.push(entry)
        return clone(entry)
      }
      if (!open) throw new HttpError(400, 'Not clocked in.')
      open.outAt = new Date().toISOString()
      return clone(open)
    })
  }

  async addMessage(input: { jobId?: string; authorName?: string; authorRole?: Role; body?: string }) {
    const body = text(input.body, 1000)
    if (!body) throw new HttpError(400, 'Write a note first.')
    const authorRole: Role = input.authorRole === 'owner' ? 'owner' : 'technician'
    return this.update(async (data) => {
      const job = must(data.jobs.find((entry) => entry.id === input.jobId), 'Job not found.')
      ownJob(data, job.id)
      const message = {
        id: uid('msg'),
        jobId: String(input.jobId),
        authorName: text(input.authorName, 80) || (authorRole === 'owner' ? BRAND.owner : 'Technician'),
        authorRole,
        body,
        createdAt: new Date().toISOString(),
      }
      data.messages.push(message)
      await queueCrm(data, {
        kind: 'note_added',
        jobId: job.id,
        summary: 'A job note was added for the office. The customer was not emailed.',
        customerContact: customerContactFor(job),
      })
      return clone(message)
    })
  }

  async addReview(jobId: string, channel: 'sms' | 'email', preview: string) {
    if (channel !== 'sms' && channel !== 'email') throw new HttpError(400, 'Choose text or email.')
    return this.update((data) => {
      const job = must(data.jobs.find((entry) => entry.id === jobId), 'Job not found.')
      ownJob(data, jobId)
      if (isDnd(job)) throw new HttpError(400, 'Mister Brush jobs are do-not-disturb. No review request is sent.')
      if (job.status !== 'completed') throw new HttpError(400, 'Finish the job before asking for a review.')
      const review = { id: uid('rev'), jobId, channel, preview, createdAt: new Date().toISOString() }
      data.reviews.push(review)
      data.activity.push({
        id: uid('act'),
        jobId,
        text: 'Review request recorded in the demo. Nothing was sent.',
        createdAt: new Date().toISOString(),
      })
      return clone(review)
    })
  }

  async saveEstimate(input: Record<string, unknown>) {
    const lines = this.estimateLines(input.lines)
    return this.update((data) => {
      const customerId = text(input.customerId, 40)
      must(data.customers.find((entry) => entry.id === customerId), 'Pick a customer.')
      const viewer = currentViewer()
      let techId = input.techId ? text(input.techId, 40) : null
      if (viewer?.role === 'technician' && !techId) techId = viewer.techId
      if (techId) must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      ownEstimate(techId)
      if (input.id) {
        const estimate = must(data.estimates.find((entry) => entry.id === input.id), 'Estimate not found.')
        ownEstimate(estimate.techId)
        if (estimate.status === 'signed') throw new HttpError(400, 'This estimate is already signed.')
        estimate.lines = lines
        estimate.note = text(input.note, 400)
        estimate.techId = techId
        return clone(estimate)
      }
      const estimate: Estimate = {
        id: uid('est'),
        customerId,
        techId,
        status: 'draft',
        lines,
        note: text(input.note, 400),
        signatureName: '',
        signatureDataUrl: '',
        signedAt: null,
        createdAt: new Date().toISOString(),
        jobId: null,
      }
      data.estimates.push(estimate)
      return clone(estimate)
    })
  }

  private estimateLines(value: unknown): Estimate['lines'] {
    if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, 'Add at least one line.')
    return value.slice(0, 12).map((line) => {
      const row = line as { name?: string; price?: number }
      return { id: uid('eline'), name: text(row.name, 80) || 'Service', price: amountOf(row.price, 'Line price') }
    })
  }

  async signEstimate(id: string, input: { signatureName?: string; signatureDataUrl?: string }) {
    const signatureName = text(input.signatureName, 80)
    const signatureDataUrl = String(input.signatureDataUrl ?? '')
    if (!signatureName) throw new HttpError(400, 'Type the name on the estimate.')
    if (!signatureDataUrl.startsWith('data:image/')) throw new HttpError(400, 'Add a signature first.')
    if (signatureDataUrl.length > 500_000) throw new HttpError(400, 'Signature file is too large.')
    return this.update(async (data) => {
      const estimate = must(data.estimates.find((entry) => entry.id === id), 'Estimate not found.')
      ownEstimate(estimate.techId)
      estimate.status = 'signed'
      estimate.signatureName = signatureName
      estimate.signatureDataUrl = signatureDataUrl
      estimate.signedAt = new Date().toISOString()
      const job = estimate.jobId ? data.jobs.find((entry) => entry.id === estimate.jobId) : undefined
      await queueCrm(data, {
        kind: 'estimate_signed',
        jobId: estimate.jobId,
        customerId: estimate.customerId,
        summary: `Estimate signed by ${signatureName}. Nothing was emailed.`,
        customerContact: customerContactFor(job),
      })
      return clone(estimate)
    })
  }

  async convertEstimate(id: string) {
    return this.update((data) => {
      const estimate = must(data.estimates.find((entry) => entry.id === id), 'Estimate not found.')
      ownEstimate(estimate.techId)
      if (estimate.status !== 'signed') throw new HttpError(400, 'Sign the estimate before making it a job.')
      if (estimate.jobId) return clone(must(data.jobs.find((job) => job.id === estimate.jobId), 'Job not found.'))
      const today = nyDateISO()
      const job: Job = {
        id: uid('job'),
        customerId: estimate.customerId,
        techId: estimate.techId,
        date: today,
        start: '09:00',
        end: '11:00',
        status: 'scheduled',
        source: 'direct',
        lines: estimate.lines.map((line) => {
          const item = data.catalog.find((entry) => entry.name === line.name)
          return {
            id: uid('line'),
            catalogId: item?.id ?? null,
            name: line.name,
            price: line.price,
            checklist: checklistFrom(item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']),
          }
        }),
        customerNotes: estimate.note,
        officeNotes: 'Created from a signed sample estimate.',
        createdAt: new Date().toISOString(),
        paySignName: '',
        paySignDataUrl: '',
        paySignedAt: null,
      }
      data.jobs.push(job)
      estimate.jobId = job.id
      data.activity.push({ id: uid('act'), jobId: job.id, text: 'Job created from a signed sample estimate.', createdAt: new Date().toISOString() })
      return clone(job)
    })
  }

  async addPayout(input: { techId?: string; amount?: number; note?: string }) {
    officeOnly()
    const amount = amountOf(input.amount, 'Payout')
    return this.update((data) => {
      must(data.techs.find((entry) => entry.id === input.techId), 'Technician not found.')
      const payout = {
        id: uid('payout'),
        techId: String(input.techId),
        amount,
        note: text(input.note, 160) || 'Sample payout recorded by the office. Not a real transfer.',
        createdAt: new Date().toISOString(),
      }
      data.payouts.push(payout)
      return clone(payout)
    })
  }

  async markSettlement(start: string, end: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      throw new HttpError(400, 'Pick a week.')
    }
    officeOnly()
    return this.update((data) => {
      const existing = data.settlements.find((entry) => entry.start === start && entry.end === end)
      if (existing) return clone(existing)
      const settlement = {
        id: uid('settle'),
        start,
        end,
        note: 'Sample Sunday settlement. Not a real transfer to Mister Brush.',
        createdAt: new Date().toISOString(),
      }
      data.settlements.push(settlement)
      return clone(settlement)
    })
  }

  async ensureLocalAdmin() {
    if (authPlan().mode !== 'local') return
    const username = process.env.LOCAL_ADMIN_USERNAME?.trim().toLowerCase() ?? ''
    const password = process.env.LOCAL_ADMIN_PASSWORD ?? ''
    if (!username || password.length < 8) return
    await this.update((data) => {
      if (data.users.some((user) => user.username === username)) return
      const { passwordSalt, passwordHash } = hashPassword(password)
      const account: AppUser = {
        id: uid('user'),
        username,
        name: 'Office',
        role: 'owner',
        techId: null,
        passwordHash,
        passwordSalt,
        active: true,
      }
      data.users.push(account)
    })
  }

  viewerForToken(token: string) {
    return this.read((data) => {
      if (!token) return null
      const tokenHash = hashToken(token)
      const session = data.sessions.find((entry) => entry.tokenHash === tokenHash && entry.expiresAt > new Date().toISOString())
      const user = session ? data.users.find((entry) => entry.id === session.userId && entry.active) : undefined
      if (!user) return null
      return { role: user.role, techId: user.techId, name: user.name, userId: user.id }
    })
  }

  async login(username: string, password: string) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    await this.ensureLocalAdmin()
    return this.update((data) => {
      const name = username.trim().toLowerCase()
      const user = data.users.find((entry) => entry.username === name && entry.active)
      if (!user || !passwordMatches(password, user.passwordSalt, user.passwordHash)) {
        throw new AccessError(401, data.users.length === 0 ? 'The office login is not set up yet.' : 'That username or password is not right.')
      }
      if (passwordNeedsRehash(user.passwordHash)) {
        const next = hashPassword(password)
        user.passwordHash = next.passwordHash
        user.passwordSalt = next.passwordSalt
      }
      const { token, tokenHash } = newSessionToken()
      data.sessions.push({
        id: uid('sess'),
        userId: user.id,
        tokenHash,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
      })
      return { token, viewer: { role: user.role, techId: user.techId ?? '', name: user.name } }
    })
  }

  async createAccount(input: { username?: string; password?: string; name?: string; role?: string; techId?: string | null }) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    officeOnly()
    const username = text(input.username, 40).toLowerCase()
    const password = String(input.password ?? '')
    const name = text(input.name, 80)
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new HttpError(400, 'Username needs 3 to 40 letters or numbers.')
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password needs at least 8 characters.')
    if (!name) throw new HttpError(400, 'Name is required.')
    const role: Role = input.role === 'owner' ? 'owner' : input.role === 'office' ? 'office' : 'technician'
    const viewer = currentViewer()
    if (role === 'owner' && viewer && viewer.role !== 'owner') throw new AccessError(403, 'Only the owner can add another owner.')
    const techId = role === 'technician' ? text(input.techId, 40) : null
    if (role === 'technician' && !techId) throw new HttpError(400, 'Pick the technician this login belongs to.')
    const { passwordSalt, passwordHash } = hashPassword(password)
    return this.update((data) => {
      if (role === 'technician') must(data.techs.find((entry) => entry.id === techId), 'Technician not found.')
      if (data.users.some((entry) => entry.username === username)) throw new HttpError(400, 'That username is already used.')
      const account: AppUser = {
        id: uid('user'),
        username,
        name,
        role,
        techId,
        passwordHash,
        passwordSalt,
        active: true,
      }
      data.users.push(account)
      audit(data, 'user_change', `Login ${username} added as ${role}.`)
      return { id: account.id, username, name, role, techId }
    })
  }

  listAccounts() {
    officeOnly()
    return this.read((data) => data.users.map((user) => ({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      techId: user.techId,
      active: user.active,
    })))
  }

  async disableAccount(id: string) {
    if (authPlan().mode !== 'local') throw new AccessError(503, 'Sign-in is not turned on.')
    officeOnly()
    return this.update((data) => {
      const user = must(data.users.find((entry) => entry.id === id), 'Login not found.')
      const viewer = currentViewer()
      if (viewer?.userId && viewer.userId === user.id) throw new HttpError(400, 'You cannot disable your own login.')
      if (user.role === 'owner' && viewer && viewer.role !== 'owner') throw new AccessError(403, 'Only the owner can disable an owner login.')
      if (user.role === 'owner' && data.users.filter((entry) => entry.role === 'owner' && entry.active).length < 2) {
        throw new HttpError(400, 'Keep at least one owner login.')
      }
      user.active = false
      data.sessions = data.sessions.filter((session) => session.userId !== user.id)
      audit(data, 'user_change', `Login ${user.username} disabled.`)
      return { id: user.id, username: user.username, active: false }
    })
  }

  auditLog() {
    ownerOnly()
    return this.read((data) => clone(data.auditLog ?? []))
  }

  exportCsv(kind: string) {
    ownerOnly()
    return this.read((data) => {
      if (kind === 'jobs') return jobsCsv(data)
      if (kind === 'invoices') return invoicesCsv(data)
      if (kind === 'payments') return paymentsCsv(data)
      throw new HttpError(400, 'Export jobs, invoices, or payments.')
    })
  }

  crmPreview() {
    officeOnly()
    return this.read((data) => crmDryRun(data))
  }

  calendarPreview() {
    officeOnly()
    return this.read((data) => clone(data.calendarOutbox ?? []))
  }
}
