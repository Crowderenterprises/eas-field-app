import { needsGeocode } from './routeMap.ts'
import type { Customer, JobPayState, JobStatus, PayMethod } from './types.ts'

export const TZ = 'America/New_York'

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Currency-safe percent. `rate` is a fraction, such as 0.3 for 30%. */
export function moneyMul(amount: number, rate: number): number {
  const cents = Math.round(amount * 100)
  return Math.round(cents * rate) / 100
}

export function money(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

export function nyDateTime(d: Date): { date: string; hour: number; minute: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]))
  let hour = Number(parts.hour)
  if (hour === 24) hour = 0
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute: Number(parts.minute),
  }
}

export function nyDateISO(d = new Date()): string {
  return nyDateTime(d).date
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12))
  return dt.toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`)
  const b = Date.parse(`${to}T12:00:00Z`)
  return Math.round((b - a) / 86_400_000)
}

export function addDaysToTimestamp(iso: string, days: number): string {
  const dt = new Date(iso)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString()
}

export function timestampNY(isoDate: string, hour: number, minute: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  for (let utcHour = -12; utcHour <= 36; utcHour++) {
    const dt = new Date(Date.UTC(y, m - 1, d, utcHour, minute, 0))
    const ny = nyDateTime(dt)
    if (ny.date === isoDate && ny.hour === hour && ny.minute === minute) return dt.toISOString()
  }
  // DST spring-forward gap (e.g. 02:xx on spring-forward Sunday): advance to the next valid hour.
  if (hour >= 0 && hour < 23) {
    for (let utcHour = -12; utcHour <= 36; utcHour++) {
      const dt = new Date(Date.UTC(y, m - 1, d, utcHour, minute, 0))
      const ny = nyDateTime(dt)
      if (ny.date === isoDate && ny.hour === hour + 1 && ny.minute === minute) return dt.toISOString()
    }
  }
  throw new Error(`Could not place ${isoDate} ${hour}:${minute} in New York time`)
}

export function pilotWeekBounds(today: string): { start: string; end: string } {
  const thisWeek = weekRange(today)
  return { start: addDays(thisWeek.start, -7), end: thisWeek.end }
}

/** Technicians can open last week, this week, and next week. */
export function techCalendarBounds(today: string): { start: string; end: string } {
  const thisWeek = weekRange(today)
  return { start: addDays(thisWeek.start, -7), end: addDays(thisWeek.end, 7) }
}

export function weekRange(isoDate: string): { start: string; end: string } {
  const [y, m, d] = isoDate.split('-').map(Number)
  const weekday = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday
  const start = addDays(isoDate, mondayOffset)
  return { start, end: addDays(start, 6) }
}

export function eachDate(start: string, end: string): string[] {
  const out: string[] = []
  let cur = start
  while (cur <= end && out.length < 14) {
    out.push(cur)
    cur = addDays(cur, 1)
  }
  return out
}

export function weekdayShort(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(
    new Date(Date.UTC(y, m - 1, d, 12)),
  )
}

export function formatDay(iso: string, withWeekday = true): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: withWeekday ? 'long' : undefined,
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d, 12)))
}

export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso))
}

export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  const ap = h >= 12 ? 'PM' : 'AM'
  const hr = h % 12 || 12
  return `${hr}:${String(m).padStart(2, '0')} ${ap}`
}

export function formatWindow(start: string, end: string): string {
  return `${formatTime(start)} – ${formatTime(end)}`
}

export function formatAddress(c: Pick<Customer, 'line1' | 'city' | 'state' | 'zip'>): string {
  return `${c.line1}, ${c.city}, ${c.state} ${c.zip}`
}

export function directionLinks(address: string, point?: { lat?: number | null; lng?: number | null }): { google: string; apple: string; waze: string } {
  const q = encodeURIComponent(address)
  const lat = point?.lat
  const lng = point?.lng
  const known = typeof lat === 'number' && typeof lng === 'number' && !needsGeocode(lat, lng)
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${q}`,
    apple: `https://maps.apple.com/?daddr=${q}`,
    waze: known ? `https://waze.com/ul?ll=${lat},${lng}&navigate=yes` : `https://waze.com/ul?q=${q}&navigate=yes`,
  }
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  scheduled: 'Scheduled',
  on_my_way: 'On my way',
  started: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const NEXT_STATUS: Record<JobStatus, JobStatus | null> = {
  scheduled: 'on_my_way',
  on_my_way: 'started',
  started: 'completed',
  completed: null,
  cancelled: null,
}

export const PREV_STATUS: Record<JobStatus, JobStatus | null> = {
  scheduled: null,
  on_my_way: 'scheduled',
  started: 'on_my_way',
  completed: 'started',
  cancelled: null,
}

export const PAY_LABEL: Record<JobPayState, string> = {
  unpaid: 'Unpaid',
  link_sent: 'Link sent',
  pending: 'Zelle pending',
  partial: 'Partial',
  paid: 'Paid',
  unknown: 'payment unknown (imported)',
}

export const METHOD_LABEL: Record<PayMethod, string> = {
  tap_to_pay: 'Tap to Pay (TEST)',
  card: 'Card on pay page (TEST)',
  apple_pay: 'Apple Pay (TEST)',
  google_pay: 'Google Pay (TEST)',
  zelle: 'Zelle',
  cash: 'Cash',
  ach: 'US bank account (TEST)',
  klarna: 'Klarna (TEST)',
  affirm: 'Affirm (TEST)',
  cash_app: 'Cash App Pay (TEST)',
  amazon_pay: 'Amazon Pay (TEST)',
  crypto: 'Crypto (TEST)',
  link: 'Link (TEST)',
}

export const SOURCE_LABEL = {
  direct: 'Express Air',
  mister_brush: 'Mister Brush',
} as const
