import { haversineM, type LatLng } from './routeMap.ts'

export type OptimizeStop = {
  id: string
  lat: number
  lng: number
  start: string
  end: string
}

export type DriveMatrix = {
  durationSec: number[][]
  distanceM: number[][]
}

const ROAD_FACTOR = 1.35
const METERS_PER_SEC = 11.176

export function minutesOf(hhmm: string): number {
  const [hour, minute] = hhmm.split(':').map(Number)
  return (hour || 0) * 60 + (minute || 0)
}

export function estimateDrive(a: LatLng, b: LatLng): { durationSec: number; distanceM: number } {
  const distanceM = haversineM(a, b) * ROAD_FACTOR
  return { distanceM, durationSec: distanceM / METERS_PER_SEC }
}

export function estimateMatrix(points: LatLng[]): DriveMatrix {
  const durationSec = points.map((from) => points.map((to) => estimateDrive(from, to).durationSec))
  const distanceM = points.map((from) => points.map((to) => estimateDrive(from, to).distanceM))
  return { durationSec, distanceM }
}

export function nearestNeighborOrder(home: LatLng | null, stops: OptimizeStop[], matrix: DriveMatrix): string[] {
  if (stops.length <= 1) return stops.map((stop) => stop.id)
  const offset = home ? 1 : 0
  const remaining = stops.map((_, index) => index)
  const order: number[] = []
  let current = home ? 0 : remaining.shift() ?? 0
  if (!home) order.push(current)
  while (remaining.length) {
    let best = 0
    let bestCost = Number.POSITIVE_INFINITY
    for (let i = 0; i < remaining.length; i += 1) {
      const cost = matrix.durationSec[current]?.[remaining[i] + offset] ?? Number.POSITIVE_INFINITY
      if (cost < bestCost) {
        best = i
        bestCost = cost
      }
    }
    current = remaining.splice(best, 1)[0] + offset
    order.push(current - offset)
  }
  if (home && order.length >= 2) {
    let closest = 0
    let closestCost = Number.POSITIVE_INFINITY
    for (let i = 0; i < order.length; i += 1) {
      const cost = matrix.durationSec[order[i] + offset]?.[0] ?? Number.POSITIVE_INFINITY
      if (cost < closestCost) {
        closest = i
        closestCost = cost
      }
    }
    if (closest !== order.length - 1) {
      const [moved] = order.splice(closest, 1)
      order.push(moved)
    }
  }
  return order.map((index) => stops[index].id)
}

export function orderFromTrip(waypointOrder: number[], stops: OptimizeStop[], hasHome: boolean): string[] | null {
  if (stops.length === 0) return []
  const expected = hasHome ? stops.length + 2 : stops.length
  if (waypointOrder.length !== expected) return null
  const start = hasHome ? 1 : 0
  const end = hasHome ? waypointOrder.length - 1 : waypointOrder.length
  const jobs = waypointOrder.slice(start, end).map((index) => index - (hasHome ? 1 : 0))
  if (jobs.some((index) => index < 0 || index >= stops.length) || new Set(jobs).size !== stops.length) return null
  return jobs.map((index) => stops[index].id)
}

export function timeOrder(stops: OptimizeStop[]): string[] {
  return stops
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
    .map((stop) => stop.id)
}

export function timesConflict(stops: OptimizeStop[], order: string[], matrix: DriveMatrix, home: LatLng | null): boolean {
  if (order.length !== stops.length) return true
  const byId = new Map(stops.map((stop, index) => [stop.id, { stop, index }]))
  const sequenced = order.map((id) => byId.get(id)).filter((entry): entry is { stop: OptimizeStop; index: number } => Boolean(entry))
  if (sequenced.length !== stops.length) return true
  for (let i = 1; i < sequenced.length; i += 1) {
    if (sequenced[i].stop.start < sequenced[i - 1].stop.start) return true
  }
  const offset = home ? 1 : 0
  let clock = home ? minutesOf(sequenced[0].stop.start) - (matrix.durationSec[0]?.[sequenced[0].index + offset] ?? 0) / 60 : minutesOf(sequenced[0].stop.start)
  for (let i = 0; i < sequenced.length; i += 1) {
    const current = sequenced[i]
    const arrive = i === 0 && !home
      ? minutesOf(current.stop.start)
      : clock + ((i === 0 ? matrix.durationSec[0]?.[current.index + offset] : matrix.durationSec[sequenced[i - 1].index + offset]?.[current.index + offset]) ?? 0) / 60
    if (arrive > minutesOf(current.stop.end) + 1) return true
    clock = Math.max(arrive, minutesOf(current.stop.start)) + Math.max(0, minutesOf(current.stop.end) - minutesOf(current.stop.start))
  }
  return false
}

export function lastStopNearestHome(home: LatLng, stops: OptimizeStop[], order: string[]): boolean {
  if (order.length === 0) return true
  const last = stops.find((stop) => stop.id === order[order.length - 1])
  if (!last) return false
  const lastDistance = haversineM(home, last)
  return stops.every((stop) => haversineM(home, stop) + 1 >= lastDistance)
}

export function formatDriveHint(distanceM: number | null, durationSec: number | null): string {
  if (distanceM == null && durationSec == null) return ''
  const miles = distanceM == null ? '' : `${(distanceM / 1609.344).toFixed(1)} mi`
  const minutes = durationSec == null ? '' : `${Math.max(1, Math.round(durationSec / 60))} min`
  return [minutes, miles].filter(Boolean).join(' · ')
}
