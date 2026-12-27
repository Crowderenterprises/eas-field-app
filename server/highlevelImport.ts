import { nyDateISO, nyDateTime, pilotWeekBounds, timestampNY } from '../shared/format.ts'
import { nextJobNumber } from '../shared/jobNumber.ts'
import { PLACEHOLDER_COORDS } from '../shared/routeMap.ts'
import type { CatalogItem, Customer, Job, JobStatus, StoreData } from '../shared/types.ts'
import { techIdForHighLevelUser } from './officeConfig.ts'
import { OWNER_TECH_ID, sampleDataOn } from './sampleData.ts'

/** First day of CRM history. The business start used for the one-time import. */
export const HISTORY_START = '2026-01-01'

const API = 'https://services.leadconnectorhq.com'
export const BLOCKED_CALENDAR_ID = 'mKxDCIQtDOqqIXfodnEn'

export const IMPORT_CALENDARS = [
  { id: '3sxeoDNEVED11Veg7SZC', name: 'Air Duct Cleaning', catalogId: 'cat_duct', price: null as number | null, misterBrush: false },
  { id: 'CNxLh9BFTMyTKqOI1mZh', name: '$69 Dryer Vent', catalogId: 'cat_dryer', price: 69, misterBrush: false },
  { id: 'wndZ45o0L2YaCMdSUlnZ', name: '$129 Chimney Sweep', catalogId: 'cat_sweep', price: 129, misterBrush: false },
  { id: '04TUmQ40zQ6XLv8jKJkw', name: '$99 Inspection', catalogId: 'cat_inspect', price: 99, misterBrush: false },
  { id: 'r3rZ6Zr0bDJHxKNk2vcH', name: '$99 Inspection', catalogId: 'cat_inspect', price: 99, misterBrush: false },
  { id: 'wEAEErenKMTa4CU0Z6ae', name: 'Mister Brush', catalogId: 'cat_sweep', price: null as number | null, misterBrush: true },
] as const

export function highlevelImportOn(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.HIGHLEVEL_TOKEN?.trim() && env.HIGHLEVEL_LOCATION_ID?.trim())
}

export function isMisterBrushTag(tags: unknown): boolean {
  if (!Array.isArray(tags)) return false
  return tags.some((tag) => String(tag).trim().toLowerCase() === 'mister brush')
}

type FetchLike = typeof fetch

type RemoteEvent = {
  id?: string
  calendarId?: string
  contactId?: string
  startTime?: string | number
  endTime?: string | number
  title?: string
  appointmentStatus?: string
  assignedUserId?: string
  notes?: string
  description?: string
  deleted?: boolean
}

type RemoteContact = {
  id?: string
  name?: string
  firstName?: string
  lastName?: string
  phone?: string
  email?: string
  address1?: string
  city?: string
  state?: string
  postalCode?: string
  tags?: unknown
  dnd?: boolean
  notes?: string
}

function visitNote(event: RemoteEvent, contact: RemoteContact | undefined): string {
  const parts = [event.notes, event.description, contact?.notes]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
  return [...new Set(parts)].join(' · ').slice(0, 500)
}

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: '2021-07-28' }
}

function when(value: string | number | undefined): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value < 1e12 ? value * 1000 : value)
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric) && /^\d+$/.test(value.trim())) return when(numeric)
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return null
}

function hhmm(date: Date) {
  const ny = nyDateTime(date)
  return `${String(ny.hour).padStart(2, '0')}:${String(ny.minute).padStart(2, '0')}`
}

function safeId(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)
}

function contactName(contact: RemoteContact) {
  const joined = [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim()
  return (contact.name || joined || 'Customer').slice(0, 80)
}

function lineFor(catalog: CatalogItem[], catalogId: string, price: number | null, jobId: string) {
  const item = catalog.find((entry) => entry.id === catalogId)
  const amount = price ?? item?.price ?? 0
  return {
    id: `${jobId}_line`,
    catalogId: item?.id ?? null,
    name: item?.name ?? 'Service',
    description: item?.description ?? '',
    price: amount,
    quantity: 1,
    unit: item?.unit || 'job',
    standardPrice: item?.price ?? amount,
    changedFromStandard: price != null && item != null && price !== item.price,
    partsMaterials: false,
    checklist: (item?.checklist ?? ['Walk the job', 'Before and after photos', 'Customer walkthrough']).map((label, index) => ({
      id: `chk_${index}`,
      label,
      done: false,
    })),
  }
}

export function appointmentCancelled(status: string | undefined): boolean {
  const value = String(status ?? '').trim().toLowerCase().replace(/[\s-]+/g, '')
  return value === 'cancelled' || value === 'canceled' || value === 'noshow' || value === 'invalid'
}

export function historyJobStatus(event: { appointmentStatus?: string }, start: Date, now = new Date()): JobStatus {
  if (appointmentCancelled(event.appointmentStatus)) return 'cancelled'
  const status = String(event.appointmentStatus ?? '').trim().toLowerCase()
  if (status === 'showed' || status === 'completed') return 'completed'
  if (start.getTime() < now.getTime()) return 'completed'
  return 'scheduled'
}

function monthChunks(startMs: number, endMs: number): { start: number; end: number }[] {
  const chunks: { start: number; end: number }[] = []
  let cursor = startMs
  while (cursor <= endMs && chunks.length < 240) {
    const next = Math.min(endMs, cursor + 31 * 24 * 60 * 60 * 1000 - 1)
    chunks.push({ start: cursor, end: next })
    cursor = next + 1
  }
  return chunks
}

async function pullCalendarEvents(
  calendarId: string,
  location: string,
  token: string,
  start: number,
  end: number,
  fetchImpl: FetchLike,
  requested: string[],
  strict = false,
): Promise<RemoteEvent[]> {
  if (calendarId === BLOCKED_CALENDAR_ID) return []
  const url = `${API}/calendars/events?locationId=${encodeURIComponent(location)}&calendarId=${encodeURIComponent(calendarId)}&startTime=${start}&endTime=${end}`
  if (url.includes(BLOCKED_CALENDAR_ID)) throw new Error('Blocked calendar must not be requested.')
  requested.push(url)
  const response = await fetchImpl(url, { headers: headers(token) })
  if (!response.ok) {
    if (strict) throw new Error(`HighLevel calendar events returned ${response.status}.`)
    return []
  }
  const body = await response.json().catch(() => ({})) as { events?: RemoteEvent[]; appointments?: RemoteEvent[] }
  const events: RemoteEvent[] = []
  for (const event of body.events ?? body.appointments ?? []) {
    const id = event.calendarId || calendarId
    if (id === BLOCKED_CALENDAR_ID) continue
    if (!IMPORT_CALENDARS.some((entry) => entry.id === id)) continue
    if (event.deleted) continue
    events.push({ ...event, calendarId: id })
  }
  return events
}

async function loadContacts(events: RemoteEvent[], token: string, fetchImpl: FetchLike, requested: string[]) {
  const contacts = new Map<string, RemoteContact>()
  for (const event of events) {
    const contactId = event.contactId?.trim()
    if (!contactId || contacts.has(contactId)) continue
    const url = `${API}/contacts/${encodeURIComponent(contactId)}`
    requested.push(url)
    const response = await fetchImpl(url, { headers: headers(token) })
    if (!response.ok) continue
    const body = await response.json().catch(() => ({})) as { contact?: RemoteContact } & RemoteContact
    const contact = body.contact ?? body
    if (contact?.id || contactId) contacts.set(contactId, { ...contact, id: contact.id || contactId })
  }
  return contacts
}

export function pilotJobWindow(now = new Date()) {
  const bounds = pilotWeekBounds(nyDateISO(now))
  const startDate = bounds.start
  return {
    startDate,
    endDate: bounds.end,
    startMs: Date.parse(timestampNY(startDate, 0, 0)),
    endMs: Date.parse(timestampNY(bounds.end, 23, 59)) + 59_999,
  }
}

export async function fetchUpcomingAppointments(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ events: RemoteEvent[]; contacts: Map<string, RemoteContact>; requested: string[] }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  const window = sampleDataOn(env) ? null : pilotJobWindow(now)
  const start = window ? window.startMs : now.getTime()
  const end = window ? window.endMs : start + 60 * 24 * 60 * 60 * 1000
  const requested: string[] = []
  const events: RemoteEvent[] = []
  for (const calendar of IMPORT_CALENDARS) {
    events.push(...await pullCalendarEvents(calendar.id, location, token, start, end, fetchImpl, requested))
  }
  const contacts = await loadContacts(events, token, fetchImpl, requested)
  return { events, contacts, requested }
}

/** Page the six allowed calendars from the business start through the end of today. */
export async function fetchHistoryAppointments(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ events: RemoteEvent[]; contacts: Map<string, RemoteContact>; requested: string[] }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  const start = Date.parse(timestampNY(HISTORY_START, 0, 0))
  const end = Date.parse(timestampNY(nyDateISO(now), 23, 59)) + 59_999
  const requested: string[] = []
  const seen = new Set<string>()
  const events: RemoteEvent[] = []
  for (const chunk of monthChunks(start, end)) {
    for (const calendar of IMPORT_CALENDARS) {
      const page = await pullCalendarEvents(calendar.id, location, token, chunk.start, chunk.end, fetchImpl, requested, true)
      for (const event of page) {
        const id = String(event.id ?? '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        events.push(event)
      }
    }
  }
  const contacts = await loadContacts(events, token, fetchImpl, requested)
  return { events, contacts, requested }
}

export type PaidInvoice = {
  id: string
  contactId: string
  amount: number
  issueDate: string
}

/** Paid HighLevel invoices, if this token can read them. A denied read returns an empty list. */
export async function fetchPaidInvoices(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
): Promise<{ invoices: PaidInvoice[]; readable: boolean }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  if (!token || !location) return { invoices: [], readable: false }
  const invoices: PaidInvoice[] = []
  const invoiceHeaders = [
    { Authorization: `Bearer ${token}`, Accept: 'application/json', Version: 'v4' },
    headers(token),
  ]
  let headerIndex = 0
  for (let offset = 0; offset < 2000; offset += 100) {
    const url = `${API}/invoices/?altId=${encodeURIComponent(location)}&altType=location&status=paid&limit=100&offset=${offset}&startAt=${HISTORY_START}&endAt=${nyDateISO()}`
    let response = await fetchImpl(url, { headers: invoiceHeaders[headerIndex] })
    if (!response.ok && headerIndex === 0 && response.status !== 401 && response.status !== 403) {
      headerIndex = 1
      response = await fetchImpl(url, { headers: invoiceHeaders[headerIndex] })
    }
    if (response.status === 401 || response.status === 403) return { invoices: [], readable: false }
    if (!response.ok) return { invoices, readable: invoices.length > 0 }
    const body = await response.json().catch(() => ({})) as {
      invoices?: {
        _id?: string
        id?: string
        status?: string
        amountPaid?: number
        total?: number
        issueDate?: string
        contactId?: string
        contactDetails?: { id?: string }
      }[]
    }
    const page = body.invoices ?? []
    for (const row of page) {
      if (String(row.status ?? '').toLowerCase() !== 'paid') continue
      const contactId = String(row.contactDetails?.id || row.contactId || '')
      const id = String(row._id || row.id || '')
      if (!contactId || !id) continue
      invoices.push({
        id,
        contactId,
        amount: Number(row.amountPaid || row.total || 0),
        issueDate: String(row.issueDate ?? '').slice(0, 10),
      })
    }
    if (page.length < 100) break
  }
  return { invoices, readable: true }
}

function refreshImportedAddress(customer: Customer, contact: RemoteContact | undefined) {
  if (!contact) return
  const line1 = (contact.address1 || '').slice(0, 120)
  const city = (contact.city || '').slice(0, 60)
  const state = (contact.state || '').slice(0, 2)
  const zip = (contact.postalCode || '').slice(0, 10)
  const before = `${customer.line1}|${customer.city}|${customer.state}|${customer.zip}`
  if (line1) customer.line1 = line1
  if (city) {
    customer.city = city
    customer.neighborhood = city
  }
  if (state) customer.state = state
  if (zip) customer.zip = zip
  const after = `${customer.line1}|${customer.city}|${customer.state}|${customer.zip}`
  if (after !== before) {
    customer.lat = PLACEHOLDER_COORDS.lat
    customer.lng = PLACEHOLDER_COORDS.lng
    customer.geocodedAddress = ''
  }
}

/**
 * An office assignment stays until someone changes it in the app.
 * HighLevel may replace it only when its assigned user changes to a user that maps to a known tech.
 * An unmapped or missing HighLevel user does not clear the app assignment.
 */
function keptAssignment(
  current: string | null,
  link: { assignedUserId?: string } | undefined,
  remoteAssigned: string,
  mappedTech: string | null,
): string | null {
  const seen = link != null && Object.prototype.hasOwnProperty.call(link, 'assignedUserId')
  const previous = link?.assignedUserId ?? ''
  if (link) link.assignedUserId = remoteAssigned
  if (mappedTech && (!current || (seen && previous !== remoteAssigned))) return mappedTech
  return current
}

export function applyImportedAppointments(
  data: StoreData,
  events: RemoteEvent[],
  contacts: Map<string, RemoteContact>,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
  options: { history?: boolean } = {},
): { created: number; updated: number; cancelled: number } {
  if (!Array.isArray(data.crmLinks)) data.crmLinks = []
  let created = 0
  let updated = 0
  let cancelled = 0
  const history = options.history === true
  const window = history || sampleDataOn(env) ? null : pilotJobWindow(now)
  const historyStart = Date.parse(timestampNY(HISTORY_START, 0, 0))
  const historyEnd = Date.parse(timestampNY(nyDateISO(now), 23, 59)) + 59_999
  for (const event of events) {
    const remoteId = safeId(String(event.id ?? ''))
    const calendar = IMPORT_CALENDARS.find((entry) => entry.id === event.calendarId)
    if (!remoteId || !calendar || event.calendarId === BLOCKED_CALENDAR_ID) continue
    const start = when(event.startTime)
    if (!start) continue
    if (history) {
      if (start.getTime() < historyStart || start.getTime() > historyEnd) continue
    } else if (window) {
      if (start.getTime() < window.startMs || start.getTime() > window.endMs) continue
    } else if (start.getTime() < now.getTime() - 60 * 60 * 1000) continue
    const remoteAssigned = event.assignedUserId?.trim() ?? ''
    const mapped = remoteAssigned
      ? techIdForHighLevelUser(remoteAssigned, env)
      : (data.techs.some((tech) => tech.id === OWNER_TECH_ID) ? OWNER_TECH_ID : (sampleDataOn(env) ? null : data.techs[0]?.id ?? null))
    const techId = mapped && data.techs.some((tech) => tech.id === mapped) ? mapped : null
    const end = when(event.endTime) ?? new Date(start.getTime() + 60 * 60 * 1000)
    const contactId = String(event.contactId ?? '')
    const contact = contacts.get(contactId)
    const brush = calendar.misterBrush || isMisterBrushTag(contact?.tags)
    const customerLocal = `cust_hl_${safeId(contactId || remoteId)}`
    let customer = data.customers.find((entry) => entry.id === customerLocal)
    if (!customer && contactId) {
      const linked = data.crmLinks.find((link) => link.kind === 'contact' && link.remoteId === contactId)
      if (linked) customer = data.customers.find((entry) => entry.id === linked.localId)
    }
    if (!customer) {
      const next: Customer = {
        id: customerLocal,
        name: contact ? contactName(contact) : (event.title || 'Customer').slice(0, 80),
        phone: brush ? '' : (contact?.phone || '').slice(0, 30),
        email: brush ? '' : (contact?.email || '').slice(0, 120),
        line1: (contact?.address1 || '').slice(0, 120),
        city: (contact?.city || '').slice(0, 60),
        state: (contact?.state || 'GA').slice(0, 2),
        zip: (contact?.postalCode || '').slice(0, 10),
        neighborhood: (contact?.city || '').slice(0, 60),
        lat: PLACEHOLDER_COORDS.lat,
        lng: PLACEHOLDER_COORDS.lng,
        notes: brush ? 'Mister Brush - do not text' : 'Imported from HighLevel.',
      }
      data.customers.push(next)
      customer = next
    } else {
      refreshImportedAddress(customer, contact)
      if (brush && !customer.notes.includes('Mister Brush')) {
        customer.notes = `${customer.notes} Mister Brush - do not text`.trim()
      }
    }
    if (contactId && !data.crmLinks.some((link) => link.kind === 'contact' && link.remoteId === contactId)) {
      data.crmLinks.push({ kind: 'contact', localId: customer.id, remoteId: contactId, updatedAt: now.toISOString() })
    }
    const existingLink = data.crmLinks.find((link) => link.kind === 'appointment' && link.remoteId === remoteId)
    const jobId = existingLink?.localId ?? `job_hl_${remoteId}`
    const date = nyDateTime(start).date
    const startText = hhmm(start)
    const endText = hhmm(end)
    const nextStatus: JobStatus = history
      ? historyJobStatus(event, start, now)
      : appointmentCancelled(event.appointmentStatus)
        ? 'cancelled'
        : (event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed' ? 'completed' : 'scheduled')
    if (nextStatus === 'cancelled') cancelled += 1
    const existing = data.jobs.find((job) => job.id === jobId)
    if (existing) {
      existing.date = date
      existing.start = startText
      existing.end = endText
      if (brush) existing.source = 'mister_brush'
      existing.techId = keptAssignment(existing.techId, existingLink, remoteAssigned, techId)
      const importedNotes = visitNote(event, contact)
      if (importedNotes && !existing.customerNotes) existing.customerNotes = importedNotes
      if (nextStatus === 'cancelled') existing.status = 'cancelled'
      else if (history && nextStatus === 'completed' && existing.status !== 'started' && existing.status !== 'on_my_way') {
        existing.status = 'completed'
        existing.completedAt = existing.completedAt ?? now.toISOString()
      } else if (!history && (event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed')) {
        existing.status = 'completed'
      }
      existing.updatedAt = now.toISOString()
      updated += 1
      continue
    }
    const job: Job = {
      id: jobId,
      customerId: customer.id,
      techId,
      date,
      start: startText,
      end: endText,
      status: nextStatus,
      source: brush ? 'mister_brush' : 'direct',
      lines: [lineFor(data.catalog, calendar.catalogId, calendar.price, jobId)],
      customerNotes: visitNote(event, contact),
      officeNotes: brush ? 'Mister Brush - do not text' : `Imported from ${calendar.name}.`,
      createdAt: now.toISOString(),
      paySignName: '',
      paySignDataUrl: '',
      paySignedAt: null,
      paySignIp: '',
      signedTotal: null,
      originalLines: [],
      recordedByName: 'HighLevel import',
      recordedByUserId: null,
      updatedAt: now.toISOString(),
      payTerms: null,
      onMyWaySentAt: null,
      onMyWayTexted: false,
      arrivedAt: null,
      completedAt: nextStatus === 'completed' ? now.toISOString() : null,
      paymentUnknown: history && nextStatus === 'completed',
      jobNumber: nextJobNumber(data.jobs),
      estimateSignToken: '',
      estimateSignUrl: '',
      estimateRemoteId: '',
      estimateRemoteNumber: '',
      estimateRemoteStatus: '',
    }
    data.jobs.push(job)
    data.crmLinks.push({ kind: 'appointment', localId: job.id, remoteId, updatedAt: now.toISOString(), assignedUserId: remoteAssigned })
    created += 1
  }
  return { created, updated, cancelled }
}
