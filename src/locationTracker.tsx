import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { locationClock, shouldSaveLocation } from '../shared/liveLocation.ts'
import { sessionUsable } from '../shared/signIn.ts'
import { useSession } from './session.tsx'

type Consent = 'yes' | 'no' | null
type Status = 'off' | 'waiting' | 'sharing' | 'denied' | 'unavailable'

function readConsent(key: string): Consent {
  try {
    const value = localStorage.getItem(key)
    return value === 'yes' || value === 'no' ? value : null
  } catch {
    return null
  }
}

function saveConsent(key: string, value: 'yes' | 'no') {
  try { localStorage.setItem(key, value) } catch { /* Remember for this visit only. */ }
}

export function LocationTracker() {
  const { ready, session, authMode } = useSession()
  const location = useLocation()
  const path = location.pathname
  const publicPage = path.startsWith('/pay/') || path.startsWith('/change-order/') ||
    ['/google-sign-in', '/google-name', '/account-not-setup', '/welcome', '/tap-test'].includes(path)
  if (!ready || !session || session.role !== 'technician' || !session.techId || !sessionUsable(session, authMode) || publicPage) return null
  return <TechLocationTracker key={`${session.techId}:${session.token ?? ''}`} techId={session.techId} token={session.token ?? ''} />
}

function TechLocationTracker({ techId, token }: { techId: string; token: string }) {
  const key = `eas-location-consent-v1:${techId}`
  const [consent, setConsent] = useState<Consent>(() => readConsent(key))
  const [status, setStatus] = useState<Status>('off')
  const [working, setWorking] = useState(() => locationClock(Date.now()).working)
  const [permissionDenied, setPermissionDenied] = useState(false)
  const [retry, setRetry] = useState(0)
  const offset = useRef(0)

  useEffect(() => {
    let disposed = false
    let watch: number | null = null
    let inFlight = false
    let denied = false
    let latest: { lat: number; lng: number; accuracy: number; captured: number } | null = null
    let lastSent: { lat: number; lng: number; at: number } | null = null
    let lastAttempt = 0
    let boundary: number | null = null
    let blockedUntilNextPeriod: string | null = null

    const now = () => Date.now() + offset.current
    const signedIn = () => {
      try {
        const saved = JSON.parse(localStorage.getItem('eas-demo-session-v1') || 'null') as { role?: string; techId?: string; token?: string } | null
        return Boolean(saved && saved.role === 'technician' && saved.techId === techId && (saved.token ?? '') === token)
      } catch {
        return false
      }
    }
    const headers = () => {
      const h = new Headers({ 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': techId })
      if (token) h.set('authorization', `Bearer ${token}`)
      return h
    }

    function stop() {
      if (watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(watch)
      watch = null
      latest = null
    }

    function active() {
      return !disposed && consent === 'yes' && blockedUntilNextPeriod !== locationClock(now()).day && document.visibilityState === 'visible' &&
        locationClock(now()).working && signedIn()
    }

    function endIfNeeded() {
      const isWorking = locationClock(now()).working
      setWorking(isWorking)
      if (!signedIn()) {
        stop()
        setWorking(false)
        setStatus('off')
        return false
      }
      if (!isWorking || document.visibilityState !== 'visible') {
        stop()
        setStatus('off')
        return false
      }
      return true
    }

    async function send() {
      if (!active() || !latest || inFlight) return
      const time = now()
      // Never reuse an old fix as though it were a new position.
      if (time - latest.captured > 90_000) return
      if (!shouldSaveLocation(lastSent, latest, time)) return
      if (time - lastAttempt < 15_000) return
      const point = latest
      inFlight = true
      lastAttempt = time
      try {
        const res = await fetch('/api/location', {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ lat: point.lat, lng: point.lng, accuracy: point.accuracy, consent: true }),
          cache: 'no-store',
        })
        if (disposed) return
        if (res.status === 401) {
          stop()
          disposed = true
          setStatus('off')
          return
        }
        if (!res.ok) {
          if (res.status === 403) {
            stop()
            blockedUntilNextPeriod = locationClock(now()).day
            setStatus('unavailable')
            endIfNeeded()
            return
          }
          throw new Error('Location upload failed')
        }
        if (!active()) return
        lastSent = { lat: point.lat, lng: point.lng, at: time }
        setStatus('sharing')
      } catch {
        if (!disposed && active()) setStatus('unavailable')
      } finally {
        inFlight = false
      }
    }

    function received(position: GeolocationPosition) {
      if (!active()) {
        endIfNeeded()
        return
      }
      if (Date.now() - position.timestamp > 90_000) return
      const captured = position.timestamp + offset.current
      if (!locationClock(captured).working) return
      latest = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
        captured,
      }
      void send()
    }

    function failed(error: GeolocationPositionError) {
      if (disposed) return
      if (error.code === error.PERMISSION_DENIED) {
        denied = true
        stop()
        setPermissionDenied(true)
        setStatus('denied')
      } else if (active()) {
        setStatus('unavailable')
      }
    }

    function start() {
      if (!endIfNeeded() || consent !== 'yes' || disposed || denied) return
      if (blockedUntilNextPeriod === locationClock(now()).day) return
      if (!navigator.geolocation) {
        setStatus('unavailable')
        return
      }
      if (watch === null) {
        lastRefresh = now()
        setPermissionDenied(false)
        setStatus('waiting')
        try {
          watch = navigator.geolocation.watchPosition(received, failed, {
            enableHighAccuracy: true,
            maximumAge: 15_000,
            timeout: 20_000,
          })
        } catch {
          setStatus('unavailable')
        }
      }
    }

    function scheduleBoundary() {
      const time = now()
      boundary = window.setTimeout(() => {
        if (disposed) return
        sync()
        scheduleBoundary()
      }, 60_000 - (time % 60_000) + 50)
    }

    function sync() {
      if (disposed) return
      if (!endIfNeeded()) return
      start()
      if (consent !== 'yes' || denied) return
      if (latest) void send()
      refreshPosition()
    }

    let lastRefresh = 0
    function refreshPosition() {
      if (!active() || denied || watch === null) return
      const time = now()
      if (latest && time - latest.captured <= 60_000) return
      if (lastSent && time - lastSent.at < 60_000) return
      if (time - lastRefresh < 60_000) return
      lastRefresh = time
      try {
        navigator.geolocation?.getCurrentPosition(received, failed, {
          enableHighAccuracy: false,
          maximumAge: 15_000,
          timeout: 20_000,
        })
      } catch {
        setStatus('unavailable')
      }
    }

    async function syncServer() {
      if (!signedIn()) return
      try {
        const res = await fetch('/api/location/status', { headers: headers(), cache: 'no-store' })
        if (!res.ok || disposed) return
        const body = await res.json() as { serverTime: number }
        if (Number.isFinite(body.serverTime)) offset.current = body.serverTime - Date.now()
      } catch {
        /* Use the device clock until the connection returns. */
      }
      if (!disposed) sync()
    }

    let permission: PermissionStatus | null = null
    const permissionChanged = () => {
      if (disposed || !permission) return
      if (permission.state === 'denied') {
        denied = true
        stop()
        setPermissionDenied(true)
        setStatus('denied')
      } else if (permission.state === 'granted' && denied) {
        denied = false
        setPermissionDenied(false)
        sync()
      }
    }
    if (consent === 'yes') {
      void navigator.permissions?.query({ name: 'geolocation' }).then((p) => {
        if (disposed) return
        permission = p
        p.addEventListener('change', permissionChanged)
        permissionChanged()
      }).catch(() => undefined)
    }

    const onHide = () => {
      stop()
      setStatus('off')
    }
    const onVisible = () => { void syncServer() }
    const onStorage = () => { sync() }

    setPermissionDenied(false)
    start()
    void syncServer()
    scheduleBoundary()
    const timer = window.setInterval(() => {
      if (disposed) return
      if (!endIfNeeded()) return
      if (consent !== 'yes' || denied) return
      start()
      void send()
      refreshPosition()
    }, 15_000)
    const clockSync = window.setInterval(() => { void syncServer() }, 10 * 60_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onVisible)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('storage', onStorage)
    return () => {
      disposed = true
      stop()
      window.clearInterval(timer)
      window.clearInterval(clockSync)
      if (boundary !== null) window.clearTimeout(boundary)
      permission?.removeEventListener('change', permissionChanged)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onVisible)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('storage', onStorage)
    }
  }, [consent, techId, token, retry])

  if (!working) return null

  if (consent === null) {
    return (
      <section className="location-consent card" role="dialog" aria-modal="false" aria-label="Location sharing" data-testid="location-consent">
        <strong>Location sharing during work hours</strong>
        <p>Express Air Solutions shares your location with the office during work hours while the app is open.</p>
        <p className="small muted">Only the owner and dispatcher can see it. Sharing stops at 8:00 PM ET and starts again at 7:00 AM ET. Locations are deleted each day.</p>
        <div className="btn-row">
          <button type="button" className="btn inline" onClick={() => { saveConsent(key, 'yes'); setConsent('yes') }}>OK, share location</button>
          <button type="button" className="btn secondary inline" onClick={() => { saveConsent(key, 'no'); setConsent('no') }}>Not now</button>
        </div>
      </section>
    )
  }

  if (consent === 'no') {
    return (
      <div className="location-indicator location-off" data-testid="location-off" role="status">
        Location sharing is off. You can keep working.{' '}
        <button type="button" onClick={() => setConsent(null)}>Turn on</button>
      </div>
    )
  }

  if (status === 'sharing') {
    return <div className="location-indicator" data-testid="location-sharing" role="status">📍 Sharing location</div>
  }
  if (status === 'denied' || permissionDenied) {
    return (
      <div className="location-indicator location-off" data-testid="location-denied" role="status">
        Location permission is off. You can keep working as usual.{' '}
        <button type="button" onClick={() => setRetry((n) => n + 1)}>Try again</button>
      </div>
    )
  }
  if (status === 'unavailable') {
    return <div className="location-indicator location-off" data-testid="location-unavailable" role="status">Location unavailable. You can keep working; the app will try again.</div>
  }
  if (status === 'waiting') {
    return <div className="location-indicator" data-testid="location-waiting" role="status">📍 Finding your location to share</div>
  }
  return null
}
