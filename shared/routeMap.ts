export type LatLng = { lat: number; lng: number }

export type RouteStop = {
  id: string
  label: string
  lat: number
  lng: number
}

export type RouteLeg = {
  fromId: string
  toId: string
  durationSec: number | null
  distanceM: number | null
}

export type RoutePlan = {
  source: 'osrm' | 'straight'
  /** Leaflet order: [lat, lng]. */
  coordinates: [number, number][]
  durationSec: number | null
  distanceM: number | null
  legs: RouteLeg[]
}

export const CARTO_LIGHT_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
export const CARTO_DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json'
export const CARTO_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, &copy; <a href="https://carto.com/attributions/">CARTO</a>'

export const OPENFREEMAP_LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/positron'
export const OPENFREEMAP_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark'
export const OPENFREEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

export const ROUTE_ATTRIBUTION = 'Route &copy; <a href="https://project-osrm.org/">OSRM</a>'

/** HighLevel import placeholder. Sample jobs use real metro-Atlanta coordinates instead. */
export const PLACEHOLDER_COORDS = { lat: 33.755, lng: -84.39 }

export const ATLANTA_BOUNDS = { south: 33.4, north: 34.2, west: -84.9, east: -83.9 }

export function validCoords(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
}

export function isPlaceholderCoords(lat: number, lng: number): boolean {
  return Math.abs(lat - PLACEHOLDER_COORDS.lat) < 0.0001 && Math.abs(lng - PLACEHOLDER_COORDS.lng) < 0.0001
}

export function inMetroAtlanta(lat: number, lng: number): boolean {
  return lat >= ATLANTA_BOUNDS.south && lat <= ATLANTA_BOUNDS.north && lng >= ATLANTA_BOUNDS.west && lng <= ATLANTA_BOUNDS.east
}

export function needsGeocode(lat: number, lng: number): boolean {
  return !validCoords(lat, lng) || isPlaceholderCoords(lat, lng)
}

/** True when stored coords are missing, still the import placeholder, or the address changed after the last lookup. */
export function customerNeedsGeocode(customer: {
  lat: number
  lng: number
  geocodedAddress?: string
}, address: string): boolean {
  if (needsGeocode(customer.lat, customer.lng)) return true
  const saved = customer.geocodedAddress?.trim() ?? ''
  return Boolean(saved) && saved !== address.replace(/\s+/g, ' ').trim()
}

export function routeCacheKey(points: LatLng[]): string {
  return points.map((point) => `${point.lng.toFixed(5)},${point.lat.toFixed(5)}`).join(';')
}

export function osrmPath(points: LatLng[]): string {
  return `/route/v1/driving/${routeCacheKey(points)}?overview=full&geometries=geojson&steps=false`
}

export function osrmTablePath(points: LatLng[]): string {
  return `/table/v1/driving/${routeCacheKey(points)}?annotations=duration,distance`
}

export function osrmTripPath(points: LatLng[], homeRoundTrip: boolean): string {
  const ends = homeRoundTrip ? '&source=first&destination=last&roundtrip=false' : '&source=first&roundtrip=false'
  return `/trip/v1/driving/${routeCacheKey(points)}?overview=false${ends}`
}

export function parseCoordList(raw: string): LatLng[] | null {
  const parts = raw.split(';').map((part) => part.trim()).filter(Boolean)
  if (parts.length < 2 || parts.length > 25) return null
  const points: LatLng[] = []
  for (const part of parts) {
    const [lngText, latText] = part.split(',')
    const lng = Number(lngText)
    const lat = Number(latText)
    if (!validCoords(lat, lng)) return null
    points.push({ lat, lng })
  }
  return points
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function parseOsrm(body: unknown, stops: RouteStop[]): RoutePlan | null {
  const root = asRecord(body)
  if (!root || root.code !== 'Ok' || !Array.isArray(root.routes) || root.routes.length === 0) return null
  const route = asRecord(root.routes[0])
  if (!route) return null
  const geometry = asRecord(route.geometry)
  if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) return null
  const coordinates: [number, number][] = []
  for (const pair of geometry.coordinates) {
    if (!Array.isArray(pair) || pair.length < 2) return null
    const lng = Number(pair[0])
    const lat = Number(pair[1])
    if (!validCoords(lat, lng)) return null
    coordinates.push([lat, lng])
  }
  if (coordinates.length < 2) return null
  const rawLegs = Array.isArray(route.legs) ? route.legs : []
  const legs: RouteLeg[] = []
  for (let index = 0; index < stops.length - 1; index += 1) {
    const leg = asRecord(rawLegs[index])
    legs.push({
      fromId: stops[index].id,
      toId: stops[index + 1].id,
      durationSec: leg ? finiteNumber(leg.duration) : null,
      distanceM: leg ? finiteNumber(leg.distance) : null,
    })
  }
  return {
    source: 'osrm',
    coordinates,
    durationSec: finiteNumber(route.duration),
    distanceM: finiteNumber(route.distance),
    legs,
  }
}

export function haversineM(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

export function straightPlan(stops: RouteStop[]): RoutePlan {
  const legs: RouteLeg[] = []
  let distanceM = 0
  for (let index = 0; index < stops.length - 1; index += 1) {
    const legDistance = haversineM(stops[index], stops[index + 1])
    distanceM += legDistance
    legs.push({
      fromId: stops[index].id,
      toId: stops[index + 1].id,
      durationSec: null,
      distanceM: legDistance,
    })
  }
  return {
    source: 'straight',
    coordinates: stops.map((stop) => [stop.lat, stop.lng]),
    durationSec: null,
    distanceM: stops.length > 1 ? distanceM : null,
    legs,
  }
}

export function formatDistance(meters: number | null): string {
  if (meters == null || !Number.isFinite(meters)) return ''
  const miles = meters / 1609.344
  if (miles < 10) return `${miles.toFixed(1)} mi`
  return `${Math.round(miles)} mi`
}

export function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) return ''
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`
}

export function formatDriveSummary(plan: RoutePlan): string {
  if (plan.legs.length === 0) return 'One stop on today’s route.'
  const distance = formatDistance(plan.distanceM)
  const duration = formatDuration(plan.durationSec)
  if (plan.source === 'osrm' && duration && distance) return `${duration} · ${distance} driving`
  if (distance) return `Straight-line order · ${distance}. Driving directions were unavailable.`
  return 'Straight-line order. Driving directions were unavailable.'
}

export function formatLeg(leg: RouteLeg | undefined, fromLabel: string): string {
  if (!leg) return ''
  const duration = formatDuration(leg.durationSec)
  const distance = formatDistance(leg.distanceM)
  const bits = [duration, distance].filter(Boolean)
  if (bits.length === 0) return ''
  return `${bits.join(' · ')} from ${fromLabel}`
}

export function attachStopIds(plan: RoutePlan, stops: RouteStop[]): RoutePlan {
  return {
    ...plan,
    legs: stops.slice(0, -1).map((stop, index) => ({
      fromId: stop.id,
      toId: stops[index + 1]?.id ?? '',
      durationSec: plan.legs[index]?.durationSec ?? null,
      distanceM: plan.legs[index]?.distanceM ?? null,
    })),
  }
}

export function legLabels(plan: RoutePlan, stops: RouteStop[]): Record<string, string> {
  const labels: Record<string, string> = {}
  for (const leg of plan.legs) {
    const from = stops.find((stop) => stop.id === leg.fromId)
    const text = formatLeg(leg, from?.label ?? 'the previous stop')
    if (text) labels[leg.toId] = text
  }
  return labels
}

export function geocodeQuery(address: string): string {
  return address.replace(/\s+/g, ' ').trim().slice(0, 200)
}
