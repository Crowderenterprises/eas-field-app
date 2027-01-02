import { HttpError } from './store.ts'
import {
  geocodeQuery,
  needsGeocode,
  osrmPath,
  osrmTablePath,
  osrmTripPath,
  parseCoordList,
  parseOsrm,
  routeCacheKey,
  validCoords,
  type LatLng,
  type RoutePlan,
  type RouteStop,
} from '../shared/routeMap.ts'
import type { DriveMatrix } from '../shared/routeOptimize.ts'

const USER_AGENT = 'ExpressAirFieldApp/1.0 (https://expressairsolutions.com; technician route map)'
const OSRM_BASE = 'https://router.project-osrm.org'
const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const CENSUS = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress'

/** Live lookups stay on. Tests skip the network unless GEOCODE=on. */
export function customerGeocodeOn(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GEOCODE === 'on') return true
  if (env.GEOCODE === 'off') return false
  if (env.NODE_TEST_CONTEXT) return false
  return true
}

type FetchLike = typeof fetch

let fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)
const routeCache = new Map<string, RoutePlan>()
const tableCache = new Map<string, DriveMatrix>()
const tripCache = new Map<string, number[]>()
const geocodeCache = new Map<string, LatLng | null>()
let geocodeChain: Promise<void> = Promise.resolve()
let lastGeocodeAt = 0

export function setRouteFetch(next: FetchLike) {
  fetchImpl = next
}

export function resetRouteLookup() {
  routeCache.clear()
  tableCache.clear()
  tripCache.clear()
  geocodeCache.clear()
  lastGeocodeAt = 0
  geocodeChain = Promise.resolve()
  fetchImpl = globalThis.fetch.bind(globalThis)
}

function stopsFromPoints(points: LatLng[]): RouteStop[] {
  return points.map((point, index) => ({
    id: `p${index}`,
    label: String(index + 1),
    lat: point.lat,
    lng: point.lng,
  }))
}

async function readJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers: {
      accept: 'application/json',
      'user-agent': USER_AGENT,
    },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new HttpError(502, 'The route service did not answer.')
  return response.json()
}

export async function lookupRoute(rawCoords: string): Promise<RoutePlan> {
  const points = parseCoordList(rawCoords)
  if (!points) throw new HttpError(400, 'Route needs at least two map points.')
  const key = routeCacheKey(points)
  const cached = routeCache.get(key)
  if (cached) return cached
  const body = await readJson(`${OSRM_BASE}${osrmPath(points)}`)
  const plan = parseOsrm(body, stopsFromPoints(points))
  if (!plan) throw new HttpError(502, 'The route service did not return a driving line.')
  routeCache.set(key, plan)
  return plan
}

function asMatrix(value: unknown, size: number): number[][] | null {
  if (!Array.isArray(value) || value.length !== size) return null
  const rows: number[][] = []
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== size) return null
    const next = row.map((cell) => (typeof cell === 'number' && Number.isFinite(cell) ? cell : Number.NaN))
    if (next.some((cell) => !Number.isFinite(cell))) return null
    rows.push(next)
  }
  return rows
}

export async function lookupTable(points: LatLng[]): Promise<DriveMatrix | null> {
  if (points.length < 2) return null
  const key = routeCacheKey(points)
  const cached = tableCache.get(key)
  if (cached) return cached
  try {
    const body = await readJson(`${OSRM_BASE}${osrmTablePath(points)}`, 3000) as { code?: string; durations?: unknown; distances?: unknown }
    if (body.code !== 'Ok') return null
    const durationSec = asMatrix(body.durations, points.length)
    const distanceM = asMatrix(body.distances, points.length)
    if (!durationSec || !distanceM) return null
    const matrix = { durationSec, distanceM }
    tableCache.set(key, matrix)
    return matrix
  } catch {
    return null
  }
}

export async function lookupTrip(points: LatLng[], homeRoundTrip: boolean): Promise<number[] | null> {
  if (points.length < 2) return null
  const key = `${homeRoundTrip ? 'home' : 'open'}:${routeCacheKey(points)}`
  const cached = tripCache.get(key)
  if (cached) return cached
  try {
    const body = await readJson(`${OSRM_BASE}${osrmTripPath(points, homeRoundTrip)}`, 3000) as { code?: string; waypoints?: { waypoint_index?: unknown }[] }
    if (body.code !== 'Ok' || !Array.isArray(body.waypoints) || body.waypoints.length !== points.length) return null
    const order = body.waypoints.map((waypoint) => Number(waypoint.waypoint_index))
    if (order.some((index) => !Number.isInteger(index) || index < 0 || index >= points.length)) return null
    tripCache.set(key, order)
    return order
  } catch {
    return null
  }
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function nominatimOnce(query: string): Promise<LatLng | null> {
  const url = `${NOMINATIM}?format=jsonv2&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`
  const body = await readJson(url)
  if (!Array.isArray(body) || body.length === 0) return null
  const row = body[0] as { lat?: unknown; lon?: unknown }
  const lat = Number(row.lat)
  const lng = Number(row.lon)
  if (!validCoords(lat, lng) || needsGeocode(lat, lng)) return null
  return { lat, lng }
}

async function censusOnce(query: string): Promise<LatLng | null> {
  const url = `${CENSUS}?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(query)}`
  const body = await readJson(url) as { result?: { addressMatches?: { coordinates?: { x?: unknown; y?: unknown } }[] } }
  const match = body.result?.addressMatches?.[0]?.coordinates
  const lat = Number(match?.y)
  const lng = Number(match?.x)
  if (!validCoords(lat, lng) || needsGeocode(lat, lng)) return null
  return { lat, lng }
}

async function geocodeOnce(query: string): Promise<LatLng | null> {
  try {
    const found = await nominatimOnce(query)
    if (found) return found
  } catch {
    /* Census is the free fallback when OpenStreetMap misses or is down. */
  }
  try {
    return await censusOnce(query)
  } catch {
    return null
  }
}

async function lookupCached(query: string): Promise<LatLng | null> {
  const key = query.toLowerCase()
  if (geocodeCache.has(key)) return geocodeCache.get(key) ?? null
  const run = geocodeChain.then(async () => {
    const gap = 1100 - (Date.now() - lastGeocodeAt)
    if (gap > 0) await wait(gap)
    lastGeocodeAt = Date.now()
    return geocodeOnce(query)
  })
  geocodeChain = run.then(() => undefined, () => undefined)
  const found = await run
  geocodeCache.set(key, found)
  return found
}

export async function lookupGeocode(rawQuery: string): Promise<LatLng> {
  const query = geocodeQuery(rawQuery)
  if (query.length < 5) throw new HttpError(400, 'Address is too short to look up.')
  const found = await lookupCached(query)
  if (!found) throw new HttpError(404, 'Address was not found.')
  return found
}

/** Street lookup first. If that misses, pin the city and state and mark the point approximate. */
export async function lookupCustomerGeocode(input: { address: string; city: string; state: string }): Promise<LatLng & { approximate: boolean }> {
  const street = geocodeQuery(input.address)
  if (street.length >= 5) {
    const found = await lookupCached(street)
    if (found) return { ...found, approximate: false }
  }
  const city = input.city.trim()
  const state = input.state.trim()
  const fallback = geocodeQuery([city, state].filter(Boolean).join(', '))
  if (fallback.length >= 5 && fallback.toLowerCase() !== street.toLowerCase()) {
    const found = await lookupCached(fallback)
    if (found) return { ...found, approximate: true }
  }
  throw new HttpError(404, 'Address was not found.')
}
