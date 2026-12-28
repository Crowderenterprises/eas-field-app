import { addDays, nyDateISO, nyDateTime, timestampNY, weekRange } from '../shared/format.ts'
import { nextJobNumber } from '../shared/jobNumber.ts'
import { PLACEHOLDER_COORDS } from '../shared/routeMap.ts'
import type { CatalogItem, Customer, Job, JobStatus, StoreData } from '../shared/types.ts'
import { settledOutsideApp } from '../shared/settledHistory.ts'
import { bootLog } from './bootLog.ts'
import { highLevelFailure, highLevelFetch } from './highlevelFetch.ts'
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

export type ImportCalendar = (typeof IMPORT_CALENDARS)[number]

/** Calendars the pull reads. HIGHLEVEL_CALENDAR_IDS can narrow the default list. The personal calendar is never included. */
export function importCalendars(env: NodeJS.ProcessEnv = process.env): ImportCalendar[] {
  const raw = env.HIGHLEVEL_CALENDAR_IDS?.trim() ?? ''
  const wanted = raw
    ? new Set(raw.split(/[,\s]+/).map((id) => id.trim()).filter(Boolean))
    : null
  return IMPORT_CALENDARS.filter((calendar) => String(calendar.id) !== BLOCKED_CALENDAR_ID && (!wanted || wanted.has(calendar.id)))
}

/** New HighLevel bookings land unassigned unless HL_NEW_JOBS_UNASSIGNED is off. */
export function newJobsUnassigned(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.HL_NEW_JOBS_UNASSIGNED ?? 'on').trim().toLowerCase()
  return raw !== 'off' && raw !== '0' && raw !== 'false'
}

export function calendarAllowed(calendarId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!calendarId || calendarId === BLOCKED_CALENDAR_ID) return false
  return importCalendars(env).some((calendar) => calendar.id === calendarId)
}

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
  users?: unknown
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

/** HighLevel times with an offset stay instants. A date or clock time with no offset is America/New_York, not UTC. */
export function highLevelWhen(value: string | number | undefined): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value < 1e12 ? value * 1000 : value)
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim()
  if (/^\d+$/.test(text)) return highLevelWhen(Number(text))
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(text)
  if (dateOnly) return new Date(timestampNY(dateOnly[1], 0, 0))
  const wall = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(text)
  if (wall) {
    const base = new Date(timestampNY(wall[1], Number(wall[2]), Number(wall[3])))
    const seconds = Number(wall[4] ?? 0)
    return seconds ? new Date(base.getTime() + seconds * 1000) : base
  }
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null
  const parsed = new Date(text)
  if (!Number.isNaN(parsed.getTime())) return parsed
  return null
}

function when(value: string | number | undefined): Date | null {
  return highLevelWhen(value)
}

function assignedUserId(event: RemoteEvent): string {
  const direct = event.assignedUserId?.trim() ?? ''
  if (direct) return direct
  if (!Array.isArray(event.users)) return ''
  const first = event.users.find((user) => String(user ?? '').trim())
  return first == null ? '' : String(first).trim()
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

function normalizeState(raw: string | undefined, fallback = ''): string {
  const value = String(raw ?? '').trim()
  if (!value) return fallback
  if (value.length === 2) return value.toUpperCase()
  if (/^georgia$/i.test(value)) return 'GA'
  return value.slice(0, 2).toUpperCase()
}

function inferMisterBrushCatalogId(event: RemoteEvent, contact: RemoteContact | undefined, fallback: string): string {
  const text = `${event.title ?? ''} ${event.notes ?? ''} ${event.description ?? ''} ${contact?.notes ?? ''}`.toLowerCase()
  if (/air\s*duct|\bduct\b/.test(text)) return 'cat_duct'
  if (/dryer\s*vent|\bdryer\b/.test(text)) return 'cat_dryer'
  if (/inspect/.test(text) && !/sweep|chimney/.test(text)) return 'cat_inspect'
  if (/chimney|sweep/.test(text)) return 'cat_sweep'
  return fallback
}

export type RemoteOpportunity = {
  id?: string
  name?: string
  contactId?: string
  contact?: { id?: string }
  pipelineId?: string
  status?: string
  monetaryValue?: number | string | null
  createdAt?: string
  updatedAt?: string
}

export type BookedPrice = {
  price: number
  coupon: boolean
  source: 'opportunity' | 'note' | 'calendar' | 'catalog'
  /** The opportunity value and the appointment text name different prices. */
  conflict: boolean
}

type MoneyMention = { amount: number; coupon: boolean; estimate: boolean }

const MONEY = /\$\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/g

/** Dollar amounts written in text. Amounts that belong to an estimate are flagged so they are not taken as the booked price. */
export function moneyMentions(text: string): MoneyMention[] {
  const out: MoneyMention[] = []
  const source = String(text ?? '')
  for (const match of source.matchAll(MONEY)) {
    const amount = Number(match[1].replace(/,/g, ''))
    if (!Number.isFinite(amount)) continue
    const index = match.index ?? 0
    const before = source.slice(Math.max(0, index - 32), index).toLowerCase()
    const after = source.slice(index + match[0].length, index + match[0].length + 16).toLowerCase()
    out.push({
      amount,
      coupon: /^\s*\)?\s*coupon/.test(after) || /coupon\s*\(?\s*$/.test(before),
      estimate: /estimate|\best[-\s]?\d/.test(before),
    })
  }
  return out
}

/** One booked amount from text, or null when there is none or the text names more than one different amount. */
export function bookedAmountInText(text: string): { amount: number; coupon: boolean } | null {
  const mentions = moneyMentions(text).filter((mention) => !mention.estimate)
  if (mentions.length === 0) return null
  const distinct = new Set(mentions.map((mention) => mention.amount))
  if (distinct.size !== 1) return null
  return { amount: mentions[0].amount, coupon: mentions.some((mention) => mention.coupon) }
}

function opportunityContact(opportunity: RemoteOpportunity): string {
  return String(opportunity.contactId || opportunity.contact?.id || '').trim()
}

function opportunityTime(opportunity: RemoteOpportunity): number {
  const updated = Date.parse(String(opportunity.updatedAt ?? ''))
  const created = Date.parse(String(opportunity.createdAt ?? ''))
  return Math.max(Number.isFinite(updated) ? updated : 0, Number.isFinite(created) ? created : 0)
}

/** Most recent open opportunity for this contact. When a pipeline is given, only that pipeline counts. */
export function openOpportunityForContact(opportunities: RemoteOpportunity[], contactId: string, pipelineId = ''): RemoteOpportunity | null {
  if (!contactId) return null
  const open = opportunities.filter((opportunity) => {
    if (opportunityContact(opportunity) !== contactId) return false
    if (String(opportunity.status ?? 'open').trim().toLowerCase() !== 'open') return false
    if (pipelineId && opportunity.pipelineId && opportunity.pipelineId !== pipelineId) return false
    return true
  })
  open.sort((a, b) => opportunityTime(b) - opportunityTime(a))
  return open[0] ?? null
}

/**
 * Booked price for an imported job, in order:
 * 1. the contact's most recent open opportunity value, when it is above $0 and the appointment text does not name a different price
 * 2. one dollar amount in the appointment title or notes
 * 3. the calendar's fixed price
 * 4. the catalog price (returned as null so the caller keeps the catalog price)
 * An opportunity value of $0 means "not set" in HighLevel, so it falls through.
 */
export function resolveBookedPrice(input: {
  opportunity: RemoteOpportunity | null
  appointmentText: string
  calendarPrice: number | null
}): BookedPrice | null {
  const note = bookedAmountInText(input.appointmentText)
  const opportunity = input.opportunity
  const value = opportunity ? Number(opportunity.monetaryValue) : NaN
  const namePrice = opportunity ? bookedAmountInText(String(opportunity.name ?? '')) : null
  const hasValue = Boolean(opportunity) && Number.isFinite(value) && value > 0
  const conflictsWithNote = hasValue && note != null && Math.abs(note.amount - value) > 0.009
  const conflictsWithName = hasValue && namePrice != null && Math.abs(namePrice.amount - value) > 0.009
  const conflict = conflictsWithNote || conflictsWithName
  if (hasValue && !conflict) {
    return { price: value, coupon: Boolean(note?.coupon || namePrice?.coupon), source: 'opportunity', conflict }
  }
  if (note) return { price: note.amount, coupon: note.coupon, source: 'note', conflict }
  if (namePrice && !hasValue) {
    return { price: namePrice.amount, coupon: namePrice.coupon, source: 'opportunity', conflict }
  }
  if (input.calendarPrice != null) return { price: input.calendarPrice, coupon: false, source: 'calendar', conflict }
  return null
}

function priceLabel(price: number): string {
  return Number.isInteger(price) ? String(price) : price.toFixed(2)
}

export function couponLineName(baseName: string, price: number): string {
  const base = baseName.replace(/\s*\(\$?[0-9.,]+\s*coupon\)\s*$/i, '').replace(/\s*\(coupon\)\s*$/i, '').trim()
  return `${base} ($${priceLabel(price)} coupon)`
}

function lineFor(catalog: CatalogItem[], catalogId: string, price: number | null, jobId: string, coupon = false) {
  const item = catalog.find((entry) => entry.id === catalogId)
  const amount = price ?? item?.price ?? 0
  return {
    id: `${jobId}_line`,
    catalogId: item?.id ?? null,
    name: coupon && price != null ? couponLineName(item?.name ?? 'Service', amount) : (item?.name ?? 'Service'),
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

export function historyJobStatus(event: { appointmentStatus?: string; deleted?: boolean }, start: Date, now = new Date()): JobStatus {
  if (event.deleted || appointmentCancelled(event.appointmentStatus)) return 'cancelled'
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
  allowedIds: Set<string>,
  strict = false,
): Promise<RemoteEvent[]> {
  if (calendarId === BLOCKED_CALENDAR_ID || !allowedIds.has(calendarId)) return []
  const url = `${API}/calendars/events?locationId=${encodeURIComponent(location)}&calendarId=${encodeURIComponent(calendarId)}&startTime=${start}&endTime=${end}`
  if (url.includes(BLOCKED_CALENDAR_ID)) throw new Error('Blocked calendar must not be requested.')
  requested.push(url)
  const response = await highLevelFetch(fetchImpl, url, { headers: headers(token) }, `calendar events ${calendarId}`)
  if (!response.ok) {
    const failure = await highLevelFailure(response, 'HighLevel calendar events')
    if (strict) throw failure
    bootLog('highlevel-calendar', { calendarId, status: failure.status, message: failure.message })
    throw failure
  }
  const body = await response.json().catch(() => ({})) as { events?: RemoteEvent[]; appointments?: RemoteEvent[] }
  const events: RemoteEvent[] = []
  for (const event of body.events ?? body.appointments ?? []) {
    const id = event.calendarId || calendarId
    if (id === BLOCKED_CALENDAR_ID || !allowedIds.has(id)) continue
    events.push({ ...event, calendarId: id })
  }
  return events
}

/** Read HighLevel opportunities (read only) so imported jobs can use the booked opportunity value. A failed read returns an empty list. */
export async function fetchOpportunities(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  requested: string[] = [],
): Promise<RemoteOpportunity[]> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  if (!token || !location) return []
  const out: RemoteOpportunity[] = []
  let url = `${API}/opportunities/search?location_id=${encodeURIComponent(location)}&limit=100`
  for (let page = 0; page < 10 && url; page++) {
    requested.push(url)
    let response: Response
    try {
      response = await highLevelFetch(fetchImpl, url, { headers: headers(token) }, 'opportunities')
    } catch (error) {
      bootLog('highlevel-opportunities', { message: error instanceof Error ? error.message : String(error) })
      return out
    }
    if (!response.ok) {
      bootLog('highlevel-opportunities', { status: response.status })
      return out
    }
    const body = await response.json().catch(() => ({})) as { opportunities?: RemoteOpportunity[]; meta?: { nextPageUrl?: string; startAfter?: number | string; startAfterId?: string } }
    const rows = body.opportunities ?? []
    out.push(...rows)
    const meta = body.meta ?? {}
    if (rows.length < 100) break
    if (meta.nextPageUrl) url = meta.nextPageUrl
    else if (meta.startAfterId) url = `${API}/opportunities/search?location_id=${encodeURIComponent(location)}&limit=100&startAfter=${encodeURIComponent(String(meta.startAfter ?? ''))}&startAfterId=${encodeURIComponent(meta.startAfterId)}`
    else break
  }
  return out
}

async function loadContacts(events: RemoteEvent[], token: string, fetchImpl: FetchLike, requested: string[]) {
  const contacts = new Map<string, RemoteContact>()
  for (const event of events) {
    const contactId = event.contactId?.trim()
    if (!contactId || contacts.has(contactId)) continue
    const url = `${API}/contacts/${encodeURIComponent(contactId)}`
    requested.push(url)
    const response = await highLevelFetch(fetchImpl, url, { headers: headers(token) }, `contact ${contactId}`)
    if (!response.ok) {
      const failure = await highLevelFailure(response, 'HighLevel contact')
      bootLog('highlevel-contact', { contactId, status: failure.status, message: failure.message })
      continue
    }
    const body = await response.json().catch(() => ({})) as { contact?: RemoteContact } & RemoteContact
    const contact = body.contact ?? body
    if (contact?.id || contactId) contacts.set(contactId, { ...contact, id: contact.id || contactId })
  }
  return contacts
}

/** Last week stays in the pull for late edits. The pull also reads the next 8 weeks. */
export function pilotJobWindow(now = new Date()) {
  const today = nyDateISO(now)
  const thisWeek = weekRange(today)
  const startDate = addDays(thisWeek.start, -7)
  const endDate = addDays(thisWeek.end, 8 * 7)
  return {
    startDate,
    endDate,
    startMs: Date.parse(timestampNY(startDate, 0, 0)),
    endMs: Date.parse(timestampNY(endDate, 23, 59)) + 59_999,
  }
}

export async function fetchUpcomingAppointments(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ events: RemoteEvent[]; contacts: Map<string, RemoteContact>; requested: string[]; opportunities: RemoteOpportunity[] }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  const calendars = importCalendars(env)
  const allowedIds = new Set(calendars.map((calendar) => calendar.id))
  const window = sampleDataOn(env) ? null : pilotJobWindow(now)
  const start = window ? window.startMs : now.getTime()
  const end = window ? window.endMs : start + 60 * 24 * 60 * 60 * 1000
  const requested: string[] = []
  const seen = new Set<string>()
  const events: RemoteEvent[] = []
  const ranges = window ? monthChunks(start, end) : [{ start, end }]
  for (const range of ranges) {
    for (const calendar of calendars) {
      const page = await pullCalendarEvents(calendar.id, location, token, range.start, range.end, fetchImpl, requested, allowedIds)
      for (const event of page) {
        const id = String(event.id ?? '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        events.push(event)
      }
    }
  }
  const contacts = await loadContacts(events.filter((event) => !event.deleted), token, fetchImpl, requested)
  const opportunities = await fetchOpportunities(env, fetchImpl, requested)
  return { events, contacts, requested, opportunities }
}

/** Page the six allowed calendars from the business start through the end of today. Contacts are not required. */
export async function fetchHistoryEvents(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ events: RemoteEvent[]; requested: string[] }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const location = env.HIGHLEVEL_LOCATION_ID?.trim() ?? ''
  const calendars = importCalendars(env)
  const allowedIds = new Set(calendars.map((calendar) => calendar.id))
  const start = Date.parse(timestampNY(HISTORY_START, 0, 0))
  const end = Date.parse(timestampNY(nyDateISO(now), 23, 59)) + 59_999
  const requested: string[] = []
  const seen = new Set<string>()
  const events: RemoteEvent[] = []
  for (const chunk of monthChunks(start, end)) {
    for (const calendar of calendars) {
      const page = await pullCalendarEvents(calendar.id, location, token, chunk.start, chunk.end, fetchImpl, requested, allowedIds, true)
      for (const event of page) {
        const id = String(event.id ?? '')
        if (!id || seen.has(id)) continue
        seen.add(id)
        events.push(event)
      }
    }
  }
  return { events, requested }
}

/** Page the six allowed calendars from the business start through the end of today. */
export async function fetchHistoryAppointments(
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ events: RemoteEvent[]; contacts: Map<string, RemoteContact>; requested: string[] }> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const pulled = await fetchHistoryEvents(env, fetchImpl, now)
  const contacts = await loadContacts(pulled.events, token, fetchImpl, pulled.requested)
  return { events: pulled.events, contacts, requested: pulled.requested }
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
    let response = await highLevelFetch(fetchImpl, url, { headers: invoiceHeaders[headerIndex] }, 'paid invoices')
    if (!response.ok && headerIndex === 0 && response.status !== 401 && response.status !== 403) {
      headerIndex = 1
      response = await highLevelFetch(fetchImpl, url, { headers: invoiceHeaders[headerIndex] }, 'paid invoices')
    }
    if (response.status === 401 || response.status === 403) return { invoices: [], readable: false }
    if (!response.ok) {
      const failure = await highLevelFailure(response, 'HighLevel invoices')
      bootLog('highlevel-invoices', { status: failure.status, message: failure.message, kept: invoices.length })
      return { invoices, readable: invoices.length > 0 }
    }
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
  const state = normalizeState(contact.state)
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
 * A job line that is still exactly what the import wrote: one catalog line at the catalog price, never edited.
 * Lines edited in the app (price, name, quantity, extra lines) are not untouched.
 */
export function untouchedImportLine(data: StoreData, job: Job): boolean {
  if (job.recordedByName !== 'HighLevel import') return false
  if (!Array.isArray(job.lines) || job.lines.length !== 1) return false
  const line = job.lines[0]
  const item = data.catalog.find((entry) => entry.id === line.catalogId)
  if (!item) return false
  if (line.name !== item.name) return false
  if ((line.quantity || 1) !== 1) return false
  if (line.changedFromStandard) return false
  if (line.price !== item.price) return false
  if ((job.originalLines ?? []).length > 0) return false
  return true
}

/**
 * Correct an imported job that still has the untouched import price to the booked price.
 * Only upcoming scheduled jobs with no payment, signature, or in-app work. Skipped when the CRM sources disagree.
 */
function correctUntouchedImportPrice(data: StoreData, job: Job, booked: BookedPrice | null, now: Date, remoteScheduled = true): boolean {
  if (!booked || booked.conflict) return false
  if (booked.source !== 'opportunity' && booked.source !== 'note') return false
  if (job.status !== 'scheduled' || !remoteScheduled) return false
  if (job.date < nyDateISO(now)) return false
  if (job.paySignedAt || job.completedAt || job.arrivedAt) return false
  if ((data.payments ?? []).some((payment) => payment.jobId === job.id && payment.status !== 'failed')) return false
  if (hasInAppJobActivity(data, job)) return false
  if (!untouchedImportLine(data, job)) return false
  const line = job.lines[0]
  const item = data.catalog.find((entry) => entry.id === line.catalogId)
  const nextName = booked.coupon ? couponLineName(item?.name ?? line.name, booked.price) : line.name
  if (line.price === booked.price && line.name === nextName) return false
  const previous = line.price
  line.price = booked.price
  line.name = nextName
  line.changedFromStandard = item != null ? booked.price !== item.price : true
  if (!Array.isArray(data.activity)) data.activity = []
  data.activity.push({
    id: `act_price_${job.id}_${now.getTime()}`.slice(0, 60),
    jobId: job.id,
    text: `Price set to the booked price $${booked.price.toFixed(2)} from HighLevel (was the imported default $${previous.toFixed(2)}).`,
    createdAt: now.toISOString(),
  })
  return true
}

const IN_APP_WORK = /Job started|Status set to (completed|started|on my way)|marked completed|Paid job/i

/** In-app payment, arrival, start, signature, photos, or a settled imported visit. */
export function hasInAppJobActivity(data: StoreData, job: Job, visitDate = job.date): boolean {
  if (job.arrivedAt || job.onMyWaySentAt) return true
  if (job.status === 'started' || job.status === 'on_my_way') return true
  if (job.paySignedAt) return true
  if (settledOutsideApp({ ...job, date: visitDate }, data)) return true
  if ((data.payments ?? []).some((payment) => payment.jobId === job.id && payment.status !== 'failed')) return true
  if ((data.photos ?? []).some((photo) => photo.jobId === job.id)) return true
  if ((data.activity ?? []).some((entry) => entry.jobId === job.id && IN_APP_WORK.test(entry.text))) return true
  return false
}

/**
 * True when this completion came only from the history import.
 * In-app payment, arrival, start, signature, photos, or a settled imported visit stay closed.
 */
export function historyImportCompletionOnly(data: StoreData, job: Job, visitDate = job.date): boolean {
  if (hasInAppJobActivity(data, job, visitDate)) return false
  return job.status === 'completed' || Boolean(job.completedAt)
}

/** A CRM note must not close a future job the pull just reset from a history-import completion. */
export function historyImportResetHolds(data: StoreData, job: Job): boolean {
  if (job.completedAt || job.status === 'completed' || job.date < nyDateISO()) return false
  if (hasInAppJobActivity(data, job)) return false
  return (data.activity ?? []).some((entry) => entry.jobId === job.id && entry.text.includes('completed only by the history import'))
}

/** Put a history-import completion back on the schedule when HighLevel books it again. */
export function reopenHistoryImportCompletion(data: StoreData, job: Job, oldDate: string, newDate: string, now: Date): boolean {
  if (!historyImportCompletionOnly(data, job, oldDate)) return false
  job.status = 'scheduled'
  job.completedAt = null
  job.techId = null
  job.payTerms = null
  job.updatedAt = now.toISOString()
  const moved = oldDate !== newDate
    ? `HighLevel moved this appointment from ${oldDate} to ${newDate} and shows it confirmed.`
    : `HighLevel shows this appointment confirmed on ${newDate}.`
  data.activity.push({
    id: `act_reopen_${job.id}_${now.getTime()}`.slice(0, 60),
    jobId: job.id,
    text: `Reset to scheduled. ${moved} It had been completed only by the history import, so the old technician and pay terms were cleared.`,
    createdAt: now.toISOString(),
  })
  return true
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
  if (link && previous !== remoteAssigned) link.assignedUserId = remoteAssigned
  else if (link && !seen) link.assignedUserId = remoteAssigned
  if (mappedTech && (!current || (seen && previous !== remoteAssigned))) return mappedTech
  return current
}

/** Move an imported job onto the HighLevel calendar date when the stored date differs. The technician assignment stays. */
export function correctImportedJobDates(
  data: StoreData,
  events: { id?: string; startTime?: string | number }[],
): number {
  let changed = 0
  for (const event of events) {
    const remoteId = safeId(String(event.id ?? ''))
    const start = highLevelWhen(event.startTime)
    if (!remoteId || !start) continue
    const link = (data.crmLinks ?? []).find((entry) => entry.kind === 'appointment' && entry.remoteId === remoteId)
    const job = link ? data.jobs.find((entry) => entry.id === link.localId) : undefined
    if (!job) continue
    const date = nyDateTime(start).date
    if (job.date === date) continue
    job.date = date
    changed += 1
  }
  return changed
}

export function importedJobDatesDiffer(
  data: StoreData,
  events: { id?: string; startTime?: string | number }[],
): boolean {
  for (const event of events) {
    const remoteId = safeId(String(event.id ?? ''))
    const start = highLevelWhen(event.startTime)
    if (!remoteId || !start) continue
    const link = (data.crmLinks ?? []).find((entry) => entry.kind === 'appointment' && entry.remoteId === remoteId)
    const job = link ? data.jobs.find((entry) => entry.id === link.localId) : undefined
    if (job && job.date !== nyDateTime(start).date) return true
  }
  return false
}

export function applyImportedAppointments(
  data: StoreData,
  events: RemoteEvent[],
  contacts: Map<string, RemoteContact>,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
  options: { history?: boolean; opportunities?: RemoteOpportunity[] } = {},
): { created: number; updated: number; cancelled: number } {
  if (!Array.isArray(data.crmLinks)) data.crmLinks = []
  let created = 0
  let updated = 0
  let cancelled = 0
  const history = options.history === true
  const window = history || sampleDataOn(env) ? null : pilotJobWindow(now)
  const historyStart = Date.parse(timestampNY(HISTORY_START, 0, 0))
  const historyEnd = Date.parse(timestampNY(nyDateISO(now), 23, 59)) + 59_999
  const calendars = importCalendars(env)
  for (const event of events) {
    const remoteId = safeId(String(event.id ?? ''))
    const calendar = calendars.find((entry) => entry.id === event.calendarId)
    if (!remoteId || !calendar || event.calendarId === BLOCKED_CALENDAR_ID) continue
    const start = when(event.startTime)
    if (!start) {
      if (event.deleted) {
        const link = data.crmLinks.find((entry) => entry.kind === 'appointment' && entry.remoteId === remoteId)
        const job = link ? data.jobs.find((entry) => entry.id === link.localId) : undefined
        if (job && job.status !== 'cancelled') {
          job.status = 'cancelled'
          job.updatedAt = now.toISOString()
          cancelled += 1
          updated += 1
        }
      }
      continue
    }
    if (history) {
      if (start.getTime() < historyStart || start.getTime() > historyEnd) continue
    } else if (window) {
      if (start.getTime() < window.startMs || start.getTime() > window.endMs) continue
    } else if (start.getTime() < now.getTime() - 60 * 60 * 1000) continue
    const remoteAssigned = assignedUserId(event)
    const mapped = remoteAssigned
      ? techIdForHighLevelUser(remoteAssigned, env)
      : (data.techs.some((tech) => tech.id === OWNER_TECH_ID) ? OWNER_TECH_ID : (sampleDataOn(env) ? null : data.techs[0]?.id ?? null))
    const mappedTech = mapped && data.techs.some((tech) => tech.id === mapped) ? mapped : null
    const techId = !history && newJobsUnassigned(env) ? null : mappedTech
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
        state: normalizeState(contact?.state, 'GA'),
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
      if (contact) {
        const nextName = contactName(contact)
        if (nextName && nextName !== 'Customer' && customer.name !== nextName) customer.name = nextName
        if (!brush) {
          const nextPhone = (contact.phone || '').slice(0, 30)
          const nextEmail = (contact.email || '').slice(0, 120)
          if (nextPhone && customer.phone !== nextPhone) customer.phone = nextPhone
          if (nextEmail && customer.email !== nextEmail) customer.email = nextEmail
        }
      }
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
      : event.deleted || appointmentCancelled(event.appointmentStatus)
        ? 'cancelled'
        : (event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed' ? 'completed' : 'scheduled')
    const existing = data.jobs.find((job) => job.id === jobId)
    const catalogId = calendar.misterBrush ? inferMisterBrushCatalogId(event, contact, calendar.catalogId) : calendar.catalogId
    const eventText = [event.title, event.notes, event.description].map((part) => String(part ?? '')).join('\n')
    // Use the appointment's own words first. Contact notes are only read when the appointment names no price.
    const appointmentText = bookedAmountInText(eventText) || !contact?.notes ? eventText : eventText + '\n' + contact.notes
    const booked = resolveBookedPrice({
      opportunity: openOpportunityForContact(options.opportunities ?? [], contactId),
      appointmentText: appointmentText.trim() ? appointmentText : String(contact?.notes ?? ''),
      calendarPrice: calendar.price,
    })
    if (existing) {
      let changed = false
      if (!history && correctUntouchedImportPrice(data, existing, booked, now, nextStatus === 'scheduled')) changed = true
      const oldDate = existing.date
      if (existing.date !== date) {
        existing.date = date
        changed = true
      }
      if (existing.start !== startText) {
        existing.start = startText
        changed = true
      }
      if (existing.end !== endText) {
        existing.end = endText
        changed = true
      }
      if (brush && existing.source !== 'mister_brush') {
        existing.source = 'mister_brush'
        changed = true
      }
      const kept = keptAssignment(existing.techId, existingLink, remoteAssigned, mappedTech)
      const nextTech = !history && newJobsUnassigned(env) && !existing.techId ? null : kept
      if (existing.techId !== nextTech) {
        existing.techId = nextTech
        changed = true
      }
      const importedNotes = visitNote(event, contact)
      if (importedNotes && !existing.customerNotes) {
        existing.customerNotes = importedNotes
        changed = true
      }
      if (nextStatus === 'cancelled') {
        if (existing.status !== 'cancelled') {
          existing.status = 'cancelled'
          changed = true
          // Count only a job that actually became cancelled. Counting every cancelled
          // appointment on every pull made each idle pull look like a change and save again.
          cancelled += 1
        }
      } else if (history && nextStatus === 'completed' && existing.status !== 'started' && existing.status !== 'on_my_way') {
        if (existing.status !== 'completed') {
          existing.status = 'completed'
          changed = true
        }
        if (!existing.completedAt) {
          existing.completedAt = now.toISOString()
          changed = true
        }
      } else if (!history && (event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed') && existing.status !== 'completed') {
        existing.status = 'completed'
        changed = true
      } else if (!history && nextStatus === 'scheduled' && existing.status === 'cancelled' && !existing.arrivedAt && !existing.completedAt) {
        existing.status = 'scheduled'
        changed = true
      }
      if (!history && nextStatus === 'scheduled' && start.getTime() > now.getTime() && reopenHistoryImportCompletion(data, existing, oldDate, date, now)) {
        changed = true
      }
      if (changed) {
        existing.updatedAt = now.toISOString()
        updated += 1
      }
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
      lines: [lineFor(data.catalog, catalogId, booked ? booked.price : calendar.price, jobId, Boolean(booked?.coupon))],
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

type AppointmentRead = {
  id?: string
  calendarId?: string
  startTime?: string | number
  endTime?: string | number
  appointmentStatus?: string
  deleted?: boolean
  assignedUserId?: string
}

/**
 * A linked job inside the pull window that the calendar list did not return is read again by appointment id.
 * A reschedule outside the window moves the job. A cancel or delete marks it cancelled. App-only jobs are left alone.
 */
export async function reconcileMissingWindowAppointments(
  data: StoreData,
  seenRemoteIds: Set<string>,
  env: NodeJS.ProcessEnv,
  fetchImpl: FetchLike,
  now = new Date(),
): Promise<{ updated: number; cancelled: number }> {
  if (sampleDataOn(env)) return { updated: 0, cancelled: 0 }
  const window = pilotJobWindow(now)
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!token) return { updated: 0, cancelled: 0 }
  let updated = 0
  let cancelled = 0
  for (const link of data.crmLinks ?? []) {
    if (link.kind !== 'appointment' || seenRemoteIds.has(link.remoteId)) continue
    const job = data.jobs.find((entry) => entry.id === link.localId)
    if (!job || job.date < window.startDate || job.date > window.endDate) continue
    const url = `${API}/calendars/events/appointments/${encodeURIComponent(link.remoteId)}`
    const response = await highLevelFetch(fetchImpl, url, { headers: headers(token) }, `appointment ${link.remoteId}`)
    if (response.status === 404) {
      if (job.status !== 'cancelled') {
        job.status = 'cancelled'
        job.updatedAt = now.toISOString()
        cancelled += 1
        updated += 1
      }
      continue
    }
    if (!response.ok) {
      const failure = await highLevelFailure(response, 'HighLevel appointment')
      throw failure
    }
    const body = await response.json().catch(() => ({})) as AppointmentRead & { appointment?: AppointmentRead; event?: AppointmentRead }
    const remote = body.appointment ?? body.event ?? body
    const calendarId = String(remote.calendarId ?? '')
    if (calendarId && !calendarAllowed(calendarId, env)) continue
    if (remote.deleted || appointmentCancelled(remote.appointmentStatus)) {
      if (job.status !== 'cancelled') {
        job.status = 'cancelled'
        job.updatedAt = now.toISOString()
        cancelled += 1
        updated += 1
      }
      continue
    }
    const start = when(remote.startTime)
    if (!start) continue
    const end = when(remote.endTime) ?? new Date(start.getTime() + 60 * 60 * 1000)
    const date = nyDateTime(start).date
    const startText = hhmm(start)
    const endText = hhmm(end)
    const oldDate = job.date
    let changed = false
    if (job.date !== date) {
      job.date = date
      changed = true
    }
    if (job.start !== startText) {
      job.start = startText
      changed = true
    }
    if (job.end !== endText) {
      job.end = endText
      changed = true
    }
    if (job.status === 'cancelled' && !job.arrivedAt && !job.completedAt) {
      job.status = 'scheduled'
      changed = true
    }
    const remoteStatus = String(remote.appointmentStatus ?? '').trim().toLowerCase()
    const confirmed = remoteStatus !== 'showed' && remoteStatus !== 'completed'
    if (confirmed && start.getTime() > now.getTime() && reopenHistoryImportCompletion(data, job, oldDate, date, now)) {
      changed = true
    }
    if (changed) {
      job.updatedAt = now.toISOString()
      updated += 1
    }
  }
  return { updated, cancelled }
}

export function pulledAppointmentIds(events: { id?: string }[]): Set<string> {
  const ids = new Set<string>()
  for (const event of events) {
    const id = safeId(String(event.id ?? ''))
    if (id) ids.add(id)
  }
  return ids
}
