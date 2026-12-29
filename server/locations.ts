import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Express, NextFunction, Request, Response } from 'express'
import { AccessError, currentViewer, type Viewer } from './access.ts'
import type { Db } from './postgres.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { scrubPartnerText } from '../shared/partnerPrivacy.ts'
import { locationClock, locationDistance, shouldSaveLocation, type LocationJob, type TeamLocations } from '../shared/liveLocation.ts'
import type { Job, StoreData } from '../shared/types.ts'

export const LOCATION_DOCUMENT_ID = 'tech-locations'
export const LOCATION_PERSIST_MS = 5 * 60_000
const MAX_TRAIL = 120

type Entry = {
  lat: number
  lng: number
  accuracy: number
  at: number
  jobId: string | null
  /** [latitude, longitude, epoch seconds] */
  trail: [number, number, number][]
}

type LocationData = { day: string; techs: Record<string, Entry> }

export interface LocationHost {
  backend: 'file' | 'postgres' | 'memory'
  file: string
  snapshot<T>(fn: (data: StoreData) => T): Promise<T>
  database<T>(fn: (db: Db) => Promise<T>): Promise<T>
}

class LocationInputError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const round = (n: number) => Math.round(n * 1e5) / 1e5

function jobsFor(data: StoreData, techId: string, day: string): { current: Job | null; next: Job | null } {
  const open = data.jobs
    .filter((job) => job.techId === techId && job.date === day && job.status !== 'completed' && job.status !== 'cancelled')
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
  const current = open.find((job) => job.status === 'started' || Boolean(job.arrivedAt))
    ?? open.find((job) => job.status === 'on_my_way')
    ?? null
  const next = open.find((job) => job.id !== current?.id) ?? null
  return { current, next }
}

export class LiveLocations {
  private data: LocationData | null = null
  private dirty = false
  private revision = 0
  private lastSaved = 0
  private persistedDay: string | null = null
  private chain: Promise<unknown> = Promise.resolve()
  private timer: ReturnType<typeof setInterval> | null = null
  now: () => number = () => Date.now()

  constructor(private host: LocationHost) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.chain.then(fn)
    this.chain = task.catch(() => undefined)
    return task
  }

  private changed() {
    this.dirty = true
    this.revision += 1
  }

  private async load(): Promise<LocationData> {
    if (!this.data) {
      let loaded: LocationData | null = null
      if (this.host.backend === 'postgres') {
        const result = await this.host.database((db) => db.query('SELECT document FROM app_document WHERE id = $1', [LOCATION_DOCUMENT_ID]))
        loaded = (result.rows[0]?.document as LocationData | undefined) ?? null
      } else if (this.host.backend === 'file') {
        const file = this.host.file + '.locations.json'
        if (existsSync(file)) loaded = JSON.parse(readFileSync(file, 'utf8')) as LocationData
      }
      this.data = loaded && typeof loaded === 'object' && loaded.techs
        ? { day: loaded.day, techs: Object.assign(Object.create(null), loaded.techs) }
        : { day: locationClock(this.now()).day, techs: Object.create(null) }
      this.lastSaved = this.now()
      this.persistedDay = loaded?.day ?? null
    }
    this.purgeOld()
    return this.data
  }

  private purgeOld() {
    if (!this.data) return
    const day = locationClock(this.now()).day
    if (this.data.day !== day) {
      const hadData = Object.keys(this.data.techs).length > 0 || this.dirty
      this.data = { day, techs: Object.create(null) }
      if (hadData) this.changed()
    } else {
      for (const [id, entry] of Object.entries(this.data.techs)) {
        if (locationClock(entry.at).day !== day) {
          delete this.data.techs[id]
          this.changed()
          continue
        }
        const trail = entry.trail.filter((point) => locationClock(point[2] * 1000).day === day)
        if (trail.length !== entry.trail.length) {
          entry.trail = trail
          this.changed()
        }
      }
    }
  }

  private async save() {
    if (!this.data || !this.dirty) return
    const revision = this.revision
    const json = JSON.stringify(this.data)
    if (this.host.backend === 'postgres') {
      await this.host.database((db) => db.query(
        `INSERT INTO app_document (id, document, version, updated_at)
         VALUES ($1, $2::jsonb, 1, now())
         ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, version = app_document.version + 1, updated_at = now()`,
        [LOCATION_DOCUMENT_ID, json],
      ))
    } else if (this.host.backend === 'file') {
      const file = this.host.file + '.locations.json'
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file + '.tmp', json, { mode: 0o600 })
      renameSync(file + '.tmp', file)
    }
    if (revision === this.revision) this.dirty = false
    this.lastSaved = this.now()
    this.persistedDay = (JSON.parse(json) as LocationData).day
  }

  report(techId: string, body: Record<string, unknown>) {
    return this.serial(async () => {
      const initial = locationClock(this.now())
      if (!initial.working) throw new LocationInputError(403, 'Location is shared only during work hours, 7:00 AM to 8:00 PM ET.')
      if (body.consent !== true) throw new LocationInputError(400, 'Location sharing needs your consent first.')
      const { lat, lng, accuracy } = body
      if (
        typeof lat !== 'number' || typeof lng !== 'number' || typeof accuracy !== 'number' ||
        !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(accuracy) ||
        Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0) || accuracy < 0
      ) throw new LocationInputError(400, 'Enter a valid location.')
      if (body.techId !== undefined && body.techId !== techId) throw new AccessError(403, 'You can share only your own location.')

      const context = await this.host.snapshot((data) => {
        const tech = data.techs.find((t) => t.id === techId && t.active)
        if (!tech) throw new AccessError(403, 'This technician account is not active.')
        const { current } = jobsFor(data, techId, initial.day)
        return { jobId: current?.id ?? null }
      })
      const data = await this.load()
      const now = this.now()
      const clock = locationClock(now)
      if (!clock.working) throw new LocationInputError(403, 'Location is shared only during work hours, 7:00 AM to 8:00 PM ET.')
      this.purgeOld()
      const currentData = this.data ?? data
      const previous = currentData.techs[techId]
      const point = { lat: round(lat), lng: round(lng) }
      if (!shouldSaveLocation(previous, point, now, 2_000)) {
        return { saved: false, throttled: true }
      }
      const trail = previous ? [...previous.trail] : []
      const last = trail[trail.length - 1]
      const moved = !last || locationDistance({ lat: last[0], lng: last[1] }, point) >= 15
      if (moved || (last && Math.floor(now / 1000) - last[2] >= 300)) {
        trail.push([point.lat, point.lng, Math.floor(now / 1000)])
      }
      if (trail.length > MAX_TRAIL) {
        // Thin the older half while keeping the start and all recent points.
        const half = Math.floor(trail.length / 2)
        const older = trail.slice(0, half).filter((_, index) => index % 2 === 0)
        trail.splice(0, trail.length, ...older, ...trail.slice(half))
      }
      currentData.techs[techId] = {
        ...point,
        accuracy: Math.min(100_000, Math.round(accuracy)),
        at: now,
        jobId: context.jobId,
        trail,
      }
      this.changed()
      if (now - this.lastSaved >= LOCATION_PERSIST_MS) {
        try { await this.save() } catch { console.error('Could not save technician locations; will retry.') }
      }
      return { saved: true, throttled: false }
    })
  }

  team(dispatcher: boolean): Promise<TeamLocations> {
    return this.serial(async () => {
      const locations = await this.load()
      return this.host.snapshot((data) => {
        const now = this.now()
        const clock = locationClock(now)
        const homes = [...new Set([
          ...data.techs.map((tech) => tech.homeAddress?.trim() ?? ''),
          ...data.googleAllowlist.map((entry) => entry.homeAddress?.trim() ?? ''),
        ].filter((address) => address.length >= 4))].map((address) => address.split(',')[0]!.trim()).filter(Boolean)
        const clean = (value: string | undefined) => {
          let text = value ?? ''
          for (const home of homes) {
            const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            text = text.replace(new RegExp(escaped, 'gi'), '')
          }
          return dispatcher ? scrubPartnerText(text) : text
        }
        const techs = data.techs.filter((tech) => {
          if (!tech.active) return false
          if (locations.day === clock.day && locations.techs[tech.id]) return true
          const users = data.users.filter((user) => user.techId === tech.id && user.active)
          const allowed = data.googleAllowlist.filter((entry) => entry.techId === tech.id && entry.active)
          if (allowed.some((entry) => entry.role === 'technician')) return true
          if (users.some((user) => user.role === 'technician')) return true
          return users.length === 0 && allowed.length === 0
        })
        return {
          day: clock.day,
          serverTime: now,
          working: clock.working,
          techs: techs.map((tech) => {
            const entry = locations.day === clock.day ? locations.techs[tech.id] : undefined
            const { current, next } = jobsFor(data, tech.id, clock.day)
            const job = current ?? next
            let summary: LocationJob | null = null
            if (job) {
              const customer = data.customers.find((c) => c.id === job.customerId)
              summary = {
                id: job.id,
                number: jobPayCode(job),
                customer: clean(customer?.name || 'Customer'),
                city: clean(customer?.city),
                start: job.start,
                status: job.status,
                kind: current ? 'current' : 'next',
              }
            }
            return {
              techId: tech.id,
              name: clean(tech.name),
              position: entry ? {
                lat: entry.lat,
                lng: entry.lng,
                accuracy: entry.accuracy,
                timestamp: new Date(entry.at).toISOString(),
              } : null,
              trail: entry ? entry.trail.map((p) => [...p] as [number, number, number]) : [],
              job: summary,
            }
          }),
        }
      })
    })
  }

  remove(techId: string, expectedTimestamp?: string) {
    return this.serial(async () => {
      const data = await this.load()
      const entry = data.techs[techId]
      if (!entry) {
        if (this.dirty) await this.save()
        return { removed: false }
      }
      if (expectedTimestamp && new Date(entry.at).toISOString() !== expectedTimestamp) {
        throw new LocationInputError(409, 'This location has changed. Reload and try again.')
      }
      delete data.techs[techId]
      this.changed()
      await this.save()
      return { removed: true }
    })
  }

  maintain(force = false) {
    return this.serial(async () => {
      await this.load()
      const now = this.now()
      const clock = locationClock(now)
      if (this.dirty && (force || (this.persistedDay !== null && clock.day !== this.persistedDay) || now - this.lastSaved >= LOCATION_PERSIST_MS || !clock.working)) {
        await this.save()
      }
    })
  }

  flush() {
    return this.serial(async () => {
      if (this.data) {
        this.purgeOld()
        await this.save()
      }
    })
  }

  start() {
    if (this.timer) return
    const tick = () => { void this.maintain().catch(() => console.error('Technician location maintenance failed; will retry.')) }
    tick()
    this.timer = setInterval(tick, 60_000)
    this.timer.unref()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

const instances = new WeakMap<object, LiveLocations>()

export function liveLocationsFor(store: { locationHost(): LocationHost }): LiveLocations {
  let locations = instances.get(store)
  if (!locations) {
    locations = new LiveLocations(store.locationHost())
    instances.set(store, locations)
  }
  return locations
}

export function registerLocationRoutes(app: Express, locations: LiveLocations) {
  function viewer(): Viewer {
    const current = currentViewer()
    if (current) return current
    throw new AccessError(401, 'Sign in is required.')
  }
  const route = (fn: (req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      res.setHeader('Cache-Control', 'no-store')
      try {
        await fn(req, res)
      } catch (error) {
        if (error instanceof LocationInputError) {
          res.status(error.status).json({ error: error.message })
          return
        }
        next(error)
      }
    }

  app.get('/api/location/status', route(async (_req, res) => {
    const who = viewer()
    if (who.role !== 'technician' || !who.techId) throw new AccessError(403, 'Only technicians share their location.')
    const now = locations.now()
    res.json({ serverTime: now, ...locationClock(now) })
  }))

  app.post('/api/location', route(async (req, res) => {
    const who = viewer()
    if (who.role !== 'technician' || !who.techId) throw new AccessError(403, 'Only technicians can report their location.')
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}
    res.json(await locations.report(who.techId, body))
  }))

  app.get('/api/locations', route(async (_req, res) => {
    const who = viewer()
    if (who.role !== 'owner' && who.role !== 'dispatcher') throw new AccessError(403, 'Only the owner and dispatcher can see team locations.')
    res.json(await locations.team(who.role === 'dispatcher'))
  }))

  app.delete('/api/locations/:techId', route(async (req, res) => {
    const who = viewer()
    if (who.role !== 'owner') throw new AccessError(403, 'Only the owner can remove a technician location.')
    const timestamp = typeof req.query.timestamp === 'string' ? req.query.timestamp : undefined
    res.json(await locations.remove(String(req.params.techId), timestamp))
  }))
}
