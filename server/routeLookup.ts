import { HttpError } from './store.ts'
import {
  geocodeQuery,
  osrmPath,
  parseCoordList,
  parseOsrm,
  routeCacheKey,
  validCoords,
  type LatLng,
  type RoutePlan,
  type RouteStop,
} from '../shared/routeMap.ts'

const USER_AGENT = 'ExpressAirFieldApp/1.0 (https://expressairsolutions.com; technician route map)'
const OSRM_BASE = 'https://router.project-osrm.org'
const NOMINATIM = 'https://nominatim.openstreetmap.org/search'

type FetchLike = typeof fetch

let fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)
const routeCache = new Map<string, RoutePlan>()
const geocodeCache = new Map<string, LatLng | null>()
let geocodeChain: Promise<void> = Promise.resolve()
let lastGeocodeAt = 0

export function setRouteFetch(next: FetchLike) {
  fetchImpl = next
}

export function resetRouteLookup() {
  routeCache.clear()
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

async function readJson(url: string): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers: {
      accept: 'application/json',
      'user-agent': USER_AGENT,
    },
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

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function geocodeOnce(query: string): Promise<LatLng | null> {
  const url = `${NOMINATIM}?format=jsonv2&limit=1&countrycodes=us&q=${encodeURIComponent(query)}`
  const body = await readJson(url)
  if (!Array.isArray(body) || body.length === 0) return null
  const row = body[0] as { lat?: unknown; lon?: unknown }
  const lat = Number(row.lat)
  const lng = Number(row.lon)
  if (!validCoords(lat, lng)) return null
  return { lat, lng }
}

export async function lookupGeocode(rawQuery: string): Promise<LatLng> {
  const query = geocodeQuery(rawQuery)
  if (query.length < 5) throw new HttpError(400, 'Address is too short to look up.')
  const key = query.toLowerCase()
  if (geocodeCache.has(key)) {
    const cached = geocodeCache.get(key)
    if (!cached) throw new HttpError(404, 'Address was not found.')
    return cached
  }
  const run = geocodeChain.then(async () => {
    const gap = 1100 - (Date.now() - lastGeocodeAt)
    if (gap > 0) await wait(gap)
    lastGeocodeAt = Date.now()
    return geocodeOnce(query)
  })
  geocodeChain = run.then(() => undefined, () => undefined)
  const found = await run
  geocodeCache.set(key, found)
  if (!found) throw new HttpError(404, 'Address was not found.')
  return found
}
