import { nyDateISO, nyDateTime, pilotWeekBounds, timestampNY } from '../shared/format.ts'
import type { CatalogItem, Customer, Job, StoreData } from '../shared/types.ts'
import { techIdForHighLevelUser } from './officeConfig.ts'
import { OWNER_TECH_ID, sampleDataOn } from './sampleData.ts'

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
    const calendarId: string = calendar.id
    if (calendarId === BLOCKED_CALENDAR_ID) continue
    const url = `${API}/calendars/events?locationId=${encodeURIComponent(location)}&calendarId=${encodeURIComponent(calendarId)}&startTime=${start}&endTime=${end}`
    if (url.includes(BLOCKED_CALENDAR_ID)) throw new Error('Blocked calendar must not be requested.')
    requested.push(url)
    const response = await fetchImpl(url, { headers: headers(token) })
    if (!response.ok) continue
    const body = await response.json().catch(() => ({})) as { events?: RemoteEvent[]; appointments?: RemoteEvent[] }
    for (const event of body.events ?? body.appointments ?? []) {
      const calendarId = event.calendarId || calendar.id
      if (calendarId === BLOCKED_CALENDAR_ID) continue
      if (!IMPORT_CALENDARS.some((entry) => entry.id === calendarId)) continue
      events.push({ ...event, calendarId })
    }
  }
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
  return { events, contacts, requested }
}

export function applyImportedAppointments(
  data: StoreData,
  events: RemoteEvent[],
  contacts: Map<string, RemoteContact>,
  now = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): { created: number; updated: number } {
  if (!Array.isArray(data.crmLinks)) data.crmLinks = []
  let created = 0
  let updated = 0
  const window = sampleDataOn(env) ? null : pilotJobWindow(now)
  for (const event of events) {
    const remoteId = safeId(String(event.id ?? ''))
    const calendar = IMPORT_CALENDARS.find((entry) => entry.id === event.calendarId)
    if (!remoteId || !calendar || event.calendarId === BLOCKED_CALENDAR_ID) continue
    const start = when(event.startTime)
    if (!start) continue
    if (window) {
      if (start.getTime() < window.startMs || start.getTime() > window.endMs) continue
    } else if (start.getTime() < now.getTime() - 60 * 60 * 1000) continue
    const mapped = event.assignedUserId?.trim()
      ? techIdForHighLevelUser(event.assignedUserId, env)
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
        lat: 33.755,
        lng: -84.39,
        notes: brush ? 'Mister Brush - do not text' : 'Imported from HighLevel.',
      }
      data.customers.push(next)
      customer = next
    } else if (brush && !customer.notes.includes('Mister Brush')) {
      customer.notes = `${customer.notes} Mister Brush - do not text`.trim()
    }
    if (contactId && !data.crmLinks.some((link) => link.kind === 'contact' && link.remoteId === contactId)) {
      data.crmLinks.push({ kind: 'contact', localId: customer.id, remoteId: contactId, updatedAt: now.toISOString() })
    }
    const existingLink = data.crmLinks.find((link) => link.kind === 'appointment' && link.remoteId === remoteId)
    const jobId = existingLink?.localId ?? `job_hl_${remoteId}`
    const date = nyDateTime(start).date
    const startText = hhmm(start)
    const endText = hhmm(end)
    const existing = data.jobs.find((job) => job.id === jobId)
    if (existing) {
      existing.date = date
      existing.start = startText
      existing.end = endText
      if (brush) existing.source = 'mister_brush'
      existing.techId = techId
      const importedNotes = visitNote(event, contact)
      if (importedNotes && !existing.customerNotes) existing.customerNotes = importedNotes
      if (event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed') existing.status = 'completed'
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
      status: event.appointmentStatus === 'showed' || event.appointmentStatus === 'completed' ? 'completed' : 'scheduled',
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
      estimateSignToken: '',
      estimateSignUrl: '',
      estimateRemoteId: '',
      estimateRemoteNumber: '',
      estimateRemoteStatus: '',
    }
    data.jobs.push(job)
    data.crmLinks.push({ kind: 'appointment', localId: job.id, remoteId, updatedAt: now.toISOString() })
    created += 1
  }
  return { created, updated }
}
