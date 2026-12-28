import type { Tech } from './types.ts'

export const HOME_KEYS = ['homeAddress', 'homeLat', 'homeLng'] as const

export type HomePoint = {
  lat: number
  lng: number
  address: string
}

export function stripHome<T extends Tech>(tech: T): T {
  const next = { ...tech }
  delete next.homeAddress
  delete next.homeLat
  delete next.homeLng
  next.homeSet = Boolean(techHome(tech))
  return next
}

export function stripHomeKeys<T>(value: T): T {
  return stripKeys(value) as T
}

function stripKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripKeys)
  if (!value || typeof value !== 'object') return value
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'homeAddress' || key === 'homeLat' || key === 'homeLng') continue
    next[key] = stripKeys(entry)
  }
  return next
}

export function techHome(tech: Pick<Tech, 'homeAddress' | 'homeLat' | 'homeLng'> | null | undefined): HomePoint | null {
  if (!tech) return null
  const lat = Number(tech.homeLat)
  const lng = Number(tech.homeLng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null
  return { lat, lng, address: tech.homeAddress?.trim() || 'Home' }
}

/** Dispatcher responses keep the home coordinates for the route map but never the street address. */
export function stripHomeAddress<T>(value: T): T {
  return stripAddress(value) as T
}

function stripAddress(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripAddress)
  if (!value || typeof value !== 'object') return value
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'homeAddress') continue
    next[key] = stripAddress(entry)
  }
  return next
}
