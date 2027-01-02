import { JobDetailsCue } from './jobCardOpen.tsx'
import { useEffect, useRef, useState } from 'react'
import * as L from 'leaflet'
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet'
import { setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'leaflet/dist/leaflet.css'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Link } from 'react-router-dom'
import { formatTime } from '../shared/format.ts'
import { lastSeen, LOCATION_STALE_MS, type TeamLocation, type TeamLocations } from '../shared/liveLocation.ts'
import {
  CARTO_ATTRIBUTION, CARTO_DARK_STYLE, CARTO_LIGHT_STYLE,
  OPENFREEMAP_ATTRIBUTION, OPENFREEMAP_DARK_STYLE, OPENFREEMAP_LIGHT_STYLE,
} from '../shared/routeMap.ts'
import { api } from './api.ts'
import { useSession } from './session.tsx'
import { useTheme } from './theme.tsx'

setWorkerUrl(workerUrl)

function stale(tech: TeamLocation, now: number) {
  return !tech.position || now - Date.parse(tech.position.timestamp) > LOCATION_STALE_MS
}

function jobText(tech: TeamLocation) {
  const job = tech.job
  if (!job) return 'No more jobs today'
  return `${job.kind === 'current' ? 'Current' : 'Next'}: ${job.number} · ${job.customer}${job.start ? ' · ' + formatTime(job.start) : ''}${job.city ? ' · ' + job.city : ''}`
}

export function TeamLiveMap() {
  const { session } = useSession()
  if (session?.role !== 'owner' && session?.role !== 'dispatcher') return null
  return <MapPanel key={session.role + (session.token ?? '')} />
}

function MapPanel() {
  const { theme } = useTheme()
  const [data, setData] = useState<TeamLocations | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(true)
  const [fallback, setFallback] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const offset = useRef(0)
  const host = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  const markers = useRef(new Map<string, L.Marker>())
  const fitted = useRef('')

  useEffect(() => {
    let disposed = false
    let pending = false
    async function load() {
      if (pending || document.visibilityState !== 'visible') return
      pending = true
      try {
        const next = await api<TeamLocations>('/api/locations', { cache: 'no-store' })
        if (disposed) return
        offset.current = next.serverTime - Date.now()
        setData(next)
        setNow(next.serverTime)
        setError('')
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : 'Could not load team locations.')
      } finally {
        pending = false
      }
    }
    void load()
    const refresh = window.setInterval(() => { void load() }, 30_000)
    const clock = window.setInterval(() => setNow(Date.now() + offset.current), 15_000)
    const visible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      window.clearInterval(refresh)
      window.clearInterval(clock)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])

  useEffect(() => {
    if (!open || !host.current) return
    const map = L.map(host.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      minZoom: 3,
    }).setView([33.78, -84.39], 10)
    map.attributionControl.setPrefix('')
    layerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    fitted.current = ''
    const resize = () => map.invalidateSize()
    const observer = new ResizeObserver(resize)
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      map.remove()
      mapRef.current = null
      layerRef.current = null
      markers.current.clear()
    }
  }, [open])

  useEffect(() => {
    const map = mapRef.current
    if (!open || !map) return
    const style = fallback
      ? (theme === 'dark' ? OPENFREEMAP_DARK_STYLE : OPENFREEMAP_LIGHT_STYLE)
      : (theme === 'dark' ? CARTO_DARK_STYLE : CARTO_LIGHT_STYLE)
    const credit = fallback ? OPENFREEMAP_ATTRIBUTION : CARTO_ATTRIBUTION
    const layer = maplibreGL({ style, attributionControl: false })
    layer.addTo(map)
    map.attributionControl.addAttribution(credit)
    const gl = layer.getMaplibreMap()
    let loaded = false
    const markLoaded = () => { loaded = true }
    gl.on('load', markLoaded)
    const timer = window.setTimeout(() => {
      if (!loaded && !fallback) setFallback(true)
    }, 8000)
    return () => {
      window.clearTimeout(timer)
      gl.off('load', markLoaded)
      map.removeLayer(layer)
      map.attributionControl.removeAttribution(credit)
    }
  }, [theme, fallback, open])

  useEffect(() => {
    const map = mapRef.current
    const group = layerRef.current
    if (!map || !group || !data) return
    const openPopups = new Set([...markers.current].filter(([, marker]) => marker.isPopupOpen()).map(([id]) => id))
    group.clearLayers()
    markers.current.clear()
    const points: [number, number][] = []
    const visible: string[] = []
    for (const tech of data.techs) {
      const position = tech.position
      if (!position) continue
      const old = stale(tech, now)
      const element = document.createElement('div')
      element.className = 'team-live-pin' + (old ? ' stale' : '')
      const dot = document.createElement('span')
      dot.className = 'team-live-dot'
      element.append(dot)
      const name = document.createElement('strong')
      name.textContent = tech.name
      element.append(name)
      const seen = document.createElement('small')
      seen.textContent = lastSeen(position.timestamp, now)
      element.append(seen)

      if (tech.trail.length > 1) {
        L.polyline(tech.trail.map((p) => [p[0], p[1]] as [number, number]), {
          color: old ? '#8a8f94' : '#247c7b',
          weight: 3,
          opacity: 0.65,
          dashArray: old ? '5 6' : undefined,
        }).addTo(group)
      }
      const content = document.createElement('div')
      const title = document.createElement('strong')
      title.textContent = tech.name
      content.append(title)
      for (const text of [
        lastSeen(position.timestamp, now),
        jobText(tech),
        `Accuracy: about ${Math.round(position.accuracy)} m`,
      ]) {
        const line = document.createElement('div')
        line.textContent = text
        content.append(line)
      }
      const marker = L.marker([position.lat, position.lng], {
        icon: L.divIcon({ className: 'team-live-icon', html: element, iconSize: [160, 48], iconAnchor: [80, 48] }),
        title: `${tech.name} — ${lastSeen(position.timestamp, now)}`,
        alt: tech.name,
        zIndexOffset: old ? 0 : 300,
      }).bindPopup(content).addTo(group)
      markers.current.set(tech.techId, marker)
      if (openPopups.has(tech.techId)) marker.openPopup()
      points.push([position.lat, position.lng])
      visible.push(tech.techId)
    }
    const signature = visible.join(',')
    if (points.length && fitted.current !== signature) {
      if (points.length === 1) map.setView(points[0]!, 12, { animate: false })
      else map.fitBounds(L.latLngBounds(points).pad(0.3), { maxZoom: 14, animate: false })
    }
    fitted.current = signature
  }, [data, now, open])

  function focus(tech: TeamLocation) {
    if (!tech.position || !mapRef.current) return
    mapRef.current.setView([tech.position.lat, tech.position.lng], Math.max(mapRef.current.getZoom(), 13))
    markers.current.get(tech.techId)?.openPopup()
  }

  return (
    <section className="card stack team-live" data-testid="team-live-map" aria-label="Team live map">
      <div className="between">
        <h2>Team live map</h2>
        <button type="button" className="btn secondary inline" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide map' : 'Show map'}
        </button>
      </div>
      {open && (
        <>
          <p className="small muted">
            {data && !data.working
              ? 'Outside work hours. Technicians share location from 7:00 AM to 8:00 PM ET while the app is open.'
              : 'Updates every 30 seconds, 7:00 AM–8:00 PM ET. Grey means not seen for over 10 minutes.'}
          </p>
          <div ref={host} className="route-map team-live-canvas" role="application" aria-label="Team live map" />
          {error && <p className="error small" role="status">{error} {data ? 'Showing the last update.' : ''}</p>}
          {!data && !error && <p className="small muted">Loading team locations…</p>}
          {data && data.techs.length > 0 && !data.techs.some((tech) => tech.position) && (
            <p className="small muted">No technician locations shared today yet.</p>
          )}
          {data && (
            <ul className="team-live-list">
              {data.techs.map((tech) => (
                <li key={tech.techId} className={stale(tech, now) ? 'stale' : ''} data-testid={`team-live-${tech.techId}`}>
                  <div className="between">
                    {tech.position
                      ? <button type="button" className="team-live-name" onClick={() => focus(tech)}>{tech.name}</button>
                      : <strong>{tech.name}</strong>}
                    <span className="small team-live-seen">{lastSeen(tech.position?.timestamp ?? null, now)}</span>
                  </div>
                  <div className="small">
                    {tech.job ? <Link className="job-card-title job-team-link" to={`/office/jobs/${encodeURIComponent(tech.job.id)}`}><span>{jobText(tech)}</span><JobDetailsCue /></Link> : jobText(tech)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
