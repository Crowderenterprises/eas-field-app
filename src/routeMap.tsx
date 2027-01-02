import { useEffect, useMemo, useRef, useState } from 'react'
import * as L from 'leaflet'
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet'
import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'leaflet/dist/leaflet.css'
import 'maplibre-gl/dist/maplibre-gl.css'
import { formatAddress } from '../shared/format.ts'
import {
  attachStopIds,
  CARTO_ATTRIBUTION,
  CARTO_DARK_STYLE,
  CARTO_LIGHT_STYLE,
  OPENFREEMAP_ATTRIBUTION,
  OPENFREEMAP_DARK_STYLE,
  OPENFREEMAP_LIGHT_STYLE,
  ROUTE_ATTRIBUTION,
  formatDriveSummary,
  formatLeg,
  geocodeQuery,
  legLabels,
  needsGeocode,
  routeCacheKey,
  straightPlan,
  validCoords,
  type LatLng,
  type RoutePlan,
  type RouteStop,
} from '../shared/routeMap.ts'
import type { HomePoint } from '../shared/homePrivacy.ts'
import type { Customer, Job } from '../shared/types.ts'
import { api, post } from './api.ts'
import { useTheme } from './theme.tsx'

setWorkerUrl(workerUrl)

const ROUTE_CACHE = 'eas-route-cache-v1'
const GEOCODE_CACHE = 'eas-geocode-cache-v1'

type Basemap = {
  style: string
  attribution: string
  fallback: boolean
}

function readCache<T>(bucket: string, key: string): T | null {
  try {
    const raw = localStorage.getItem(bucket)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Record<string, T>
    return parsed[key] ?? null
  } catch {
    return null
  }
}

function writeCache<T>(bucket: string, key: string, value: T) {
  try {
    const raw = localStorage.getItem(bucket)
    const parsed = raw ? JSON.parse(raw) as Record<string, T> : {}
    parsed[key] = value
    const keys = Object.keys(parsed)
    if (keys.length > 40) delete parsed[keys[0]]
    localStorage.setItem(bucket, JSON.stringify(parsed))
  } catch {
    /* The route still draws for this visit. */
  }
}

function pinIcon(label: string, kind: 'stop' | 'start' | 'home', selected: boolean) {
  const safe = label === 'Home' || label === 'You' ? label : (label.replace(/[^0-9A-Za-z]/g, '').slice(0, 3) || '•')
  return L.divIcon({
    className: `route-pin ${kind}${selected ? ' selected' : ''}`,
    html: `<span>${safe}</span>`,
    iconSize: label === 'Home' ? [42, 30] : [30, 30],
    iconAnchor: label === 'Home' ? [21, 15] : [15, 15],
  })
}

async function resolvePoint(customer: Customer): Promise<LatLng | null> {
  if (!needsGeocode(customer.lat, customer.lng) && validCoords(customer.lat, customer.lng)) {
    return { lat: customer.lat, lng: customer.lng }
  }
  const query = geocodeQuery(formatAddress(customer))
  const cached = readCache<LatLng>(GEOCODE_CACHE, query.toLowerCase())
  if (cached && validCoords(cached.lat, cached.lng) && !needsGeocode(cached.lat, cached.lng)) return cached
  try {
    const found = await post<LatLng>(`/api/customers/${encodeURIComponent(customer.id)}/geocode`)
    if (validCoords(found.lat, found.lng) && !needsGeocode(found.lat, found.lng)) {
      writeCache(GEOCODE_CACHE, query.toLowerCase(), found)
      return found
    }
  } catch {
    /* Unknown locations stay off the downtown placeholder pin. */
  }
  return null
}

async function loadPlan(stops: RouteStop[]): Promise<RoutePlan> {
  if (stops.length < 2) return straightPlan(stops)
  const key = routeCacheKey(stops)
  const cached = readCache<RoutePlan>(ROUTE_CACHE, key)
  if (cached?.coordinates?.length) return attachStopIds(cached, stops)
  try {
    const plan = await api<RoutePlan>(`/api/route?coords=${encodeURIComponent(key)}`)
    if (plan?.coordinates?.length) {
      writeCache(ROUTE_CACHE, key, plan)
      return attachStopIds(plan, stops)
    }
  } catch {
    /* Draw straight lines between the pins. */
  }
  return straightPlan(stops)
}

function basemapFor(theme: 'light' | 'dark', fallback: boolean): Basemap {
  if (fallback) {
    return {
      style: theme === 'dark' ? OPENFREEMAP_DARK_STYLE : OPENFREEMAP_LIGHT_STYLE,
      attribution: OPENFREEMAP_ATTRIBUTION,
      fallback: true,
    }
  }
  return {
    style: theme === 'dark' ? CARTO_DARK_STYLE : CARTO_LIGHT_STYLE,
    attribution: CARTO_ATTRIBUTION,
    fallback: false,
  }
}

export function RouteMap({
  jobs,
  customers,
  selectedId,
  onSelect,
  onLegs,
  home = null,
  onHomeDrive,
  onUnknown,
}: {
  jobs: Job[]
  customers: Customer[]
  selectedId: string
  onSelect: (jobId: string) => void
  onLegs?: (labels: Record<string, string>) => void
  home?: HomePoint | null
  onHomeDrive?: (label: string) => void
  onUnknown?: (jobIds: string[]) => void
}) {
  const { theme } = useTheme()
  const host = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const baseRef = useRef<L.Layer | null>(null)
  const lineRef = useRef<L.Polyline | null>(null)
  const markersRef = useRef<L.Marker[]>([])
  const [here, setHere] = useState<LatLng | null>(null)
  const [stops, setStops] = useState<RouteStop[]>([])
  const [plan, setPlan] = useState<RoutePlan | null>(null)
  const [status, setStatus] = useState('Loading the route map.')
  const [fallbackTiles, setFallbackTiles] = useState(false)
  const jobKey = jobs.map((job) => `${job.id}:${job.customerId}:${job.start}`).join(',')
  const customerKey = customers.map((customer) => `${customer.id}:${customer.lat}:${customer.lng}:${customer.line1}`).join('|')
  const onSelectRef = useRef(onSelect)
  const onLegsRef = useRef(onLegs)
  const onHomeDriveRef = useRef(onHomeDrive)
  const onUnknownRef = useRef(onUnknown)
  const jobsRef = useRef(jobs)
  const customersRef = useRef(customers)
  const homeRef = useRef(home)
  onSelectRef.current = onSelect
  onLegsRef.current = onLegs
  onHomeDriveRef.current = onHomeDrive
  onUnknownRef.current = onUnknown
  jobsRef.current = jobs
  customersRef.current = customers
  homeRef.current = home
  const homeKey = home ? `${home.lat}:${home.lng}:${home.address}` : ''

  useEffect(() => {
    if (homeRef.current || !navigator.geolocation) return
    let cancelled = false
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return
        const next = { lat: position.coords.latitude, lng: position.coords.longitude }
        if (validCoords(next.lat, next.lng)) setHere(next)
      },
      () => {
        if (!cancelled) setHere(null)
      },
      { enableHighAccuracy: false, timeout: 4000, maximumAge: 60_000 },
    )
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function build() {
      const next: RouteStop[] = []
      const homePoint = homeRef.current
      if (homePoint && validCoords(homePoint.lat, homePoint.lng)) {
        next.push({ id: 'home-start', label: 'Home', lat: homePoint.lat, lng: homePoint.lng })
      } else if (here) {
        next.push({ id: 'here', label: 'You', lat: here.lat, lng: here.lng })
      }
      let number = 0
      const unknown: string[] = []
      for (const job of jobsRef.current) {
        const customer = customersRef.current.find((item) => item.id === job.customerId)
        if (!customer) {
          unknown.push(job.id)
          continue
        }
        const point = await resolvePoint(customer)
        if (cancelled) return
        if (!point) {
          unknown.push(job.id)
          continue
        }
        number += 1
        next.push({ id: job.id, label: String(number), lat: point.lat, lng: point.lng })
      }
      if (!cancelled) onUnknownRef.current?.(unknown)
      if (homePoint && validCoords(homePoint.lat, homePoint.lng) && number > 0) {
        next.push({ id: 'home-end', label: 'Home', lat: homePoint.lat, lng: homePoint.lng })
      }
      if (cancelled) return
      setStops(next)
      if (next.length === 0) {
        setPlan(null)
        setStatus('No mapped stops for this route.')
        onLegsRef.current?.({})
        onHomeDriveRef.current?.('')
        return
      }
      setStatus('Finding the driving route.')
      const drawn = await loadPlan(next)
      if (cancelled) return
      setPlan(drawn)
      setStatus(formatDriveSummary(drawn))
      onLegsRef.current?.(legLabels(drawn, next))
      const homeLeg = drawn.legs.find((leg) => leg.toId === 'home-end')
      onHomeDriveRef.current?.(homeLeg ? `Drive home: ${formatLeg(homeLeg, 'the last job')}` : '')
    }
    void build()
    return () => {
      cancelled = true
    }
  }, [jobKey, customerKey, here, homeKey])

  const basemap = useMemo(() => basemapFor(theme, fallbackTiles), [theme, fallbackTiles])

  useEffect(() => {
    if (!host.current || mapRef.current) return
    const map = L.map(host.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      dragging: true,
      minZoom: 3,
    }).setView([33.78, -84.39], 11)
    map.attributionControl.setPrefix('')
    mapRef.current = map
    const resize = () => map.invalidateSize()
    const timer = window.setTimeout(resize, 50)
    window.addEventListener('resize', resize)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', resize)
      map.remove()
      mapRef.current = null
      baseRef.current = null
      lineRef.current = null
      markersRef.current = []
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (baseRef.current) {
      map.removeLayer(baseRef.current)
      baseRef.current = null
    }
    let cancelled = false
    let loaded = false
    const credit = `${basemap.attribution}, ${ROUTE_ATTRIBUTION}`
    const layer = maplibreGL({
      style: basemap.style,
      attributionControl: false,
    })
    layer.addTo(map)
    map.attributionControl.addAttribution(credit)
    baseRef.current = layer
    const gl = layer.getMaplibreMap()
    const markLoaded = () => {
      loaded = true
    }
    gl.on('load', markLoaded)
    const timer = window.setTimeout(() => {
      if (!cancelled && !loaded && !basemap.fallback) setFallbackTiles(true)
    }, 8000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      gl.off('load', markLoaded)
      map.attributionControl.removeAttribution(credit)
    }
  }, [basemap])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    for (const marker of markersRef.current) marker.remove()
    markersRef.current = []
    if (lineRef.current) {
      lineRef.current.remove()
      lineRef.current = null
    }
    if (stops.length === 0) return
    if (plan && plan.coordinates.length > 1) {
      lineRef.current = L.polyline(plan.coordinates, {
        color: theme === 'dark' ? '#8fd9d4' : '#247c7b',
        weight: 4,
        opacity: 0.92,
        dashArray: plan.source === 'straight' ? '7 8' : undefined,
      }).addTo(map)
    }
    for (const stop of stops) {
      const marker = L.marker([stop.lat, stop.lng], {
        icon: pinIcon(stop.label, stop.id === 'here' || stop.id.startsWith('home-') ? (stop.id.startsWith('home-') ? 'home' : 'start') : 'stop', stop.id === selectedId),
        keyboard: stop.id !== 'here' && !stop.id.startsWith('home-'),
        title: stop.id === 'here' ? 'Your location' : stop.id.startsWith('home-') ? 'Home' : `Stop ${stop.label}`,
        zIndexOffset: stop.id === selectedId ? 600 : 0,
      }).addTo(map)
      if (stop.id !== 'here' && !stop.id.startsWith('home-')) {
        marker.on('click', () => onSelectRef.current(stop.id))
      }
      markersRef.current.push(marker)
    }
    const bounds = L.latLngBounds(stops.map((stop) => [stop.lat, stop.lng] as [number, number]))
    if (plan) {
      for (const point of plan.coordinates) bounds.extend(point)
    }
    map.fitBounds(bounds.pad(0.18), { maxZoom: 14, animate: false })
    window.setTimeout(() => map.invalidateSize(), 40)
  }, [stops, plan, selectedId, theme])

  return (
    <section className="route-panel" data-testid="route-map" data-route-source={plan?.source ?? 'pending'}>
      <div ref={host} className="route-map" role="application" aria-label="Today's route map" />
      <p className="small muted" data-testid="route-summary">{status}</p>
    </section>
  )
}

export function scrollToStop(jobId: string, prefix: 'stop' | 'show') {
  const node = document.getElementById(`${prefix}-${jobId}`)
  node?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
