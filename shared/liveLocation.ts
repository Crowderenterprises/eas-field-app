export const LOCATION_INTERVAL_MS = 60_000
export const LOCATION_MOVE_METERS = 100
export const LOCATION_MIN_MOVE_INTERVAL_MS = 15_000
export const LOCATION_STALE_MS = 10 * 60_000

const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function locationClock(now: number): { day: string; working: boolean } {
  const parts = Object.fromEntries(eastern.formatToParts(new Date(now)).map((p) => [p.type, p.value]))
  const hour = Number(parts.hour) % 24
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    working: hour >= 7 && hour < 20,
  }
}

export function locationDistance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function shouldSaveLocation(
  last: { lat: number; lng: number; at: number } | null | undefined,
  next: { lat: number; lng: number },
  now: number,
  tolerance = 0,
): boolean {
  if (!last) return true
  const elapsed = now - last.at
  if (elapsed >= LOCATION_INTERVAL_MS - tolerance) return true
  return elapsed >= LOCATION_MIN_MOVE_INTERVAL_MS && locationDistance(last, next) > LOCATION_MOVE_METERS
}

export function lastSeen(timestamp: string | null, now: number): string {
  if (!timestamp) return 'Not seen today'
  const minutes = Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60_000))
  return minutes < 1 ? 'Last seen just now' : `Last seen ${minutes} min ago`
}

export type LocationJob = {
  id: string
  number: string
  customer: string
  city: string
  start: string
  status: string
  kind: 'current' | 'next'
}

export type TeamLocation = {
  techId: string
  name: string
  position: { lat: number; lng: number; accuracy: number; timestamp: string } | null
  trail: [number, number, number][]
  job: LocationJob | null
}

export type TeamLocations = {
  day: string
  serverTime: number
  working: boolean
  techs: TeamLocation[]
}
