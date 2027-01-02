import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import type { Role, StoreData } from '../shared/types.ts'
import { locationClock } from '../shared/liveLocation.ts'
import { createApp } from './app.ts'
import { signGoogleSession } from './googleSession.ts'
import { LOCATION_DOCUMENT_ID, liveLocationsFor } from './locations.ts'
import type { Db } from './postgres.ts'
import { createSeed } from './seed.ts'
import { Store } from './store.ts'

const roles: Record<string, { email: string; role: Role; techId: string | null }> = {
  owner: { email: 'owner@example.com', role: 'owner', techId: null },
  dispatcher: { email: 'dispatch@example.com', role: 'dispatcher', techId: null },
  tech: { email: 'tech@example.com', role: 'technician', techId: 'tech_marcus' },
  other: { email: 'other@example.com', role: 'technician', techId: 'tech_alicia' },
  office: { email: 'office@example.com', role: 'office', techId: null },
}
const secret = 'location-test-secret-only'
const env = {
  AUTH_MODE: 'google',
  SAMPLE_DATA: 'off',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  SESSION_SECRET: secret,
  OWNER_GOOGLE_EMAILS: 'owner@example.com',
  ALLOWED_USERS: undefined,
  DISPATCHER_GOOGLE_EMAIL: undefined,
  HIGHLEVEL_TOKEN: undefined,
  DATABASE_URL: undefined,
}

function fixture(): StoreData {
  const data = createSeed('2026-12-29')
  data.users = Object.entries(roles).map(([key, r]) => ({
    id: 'user_' + key, username: r.email, name: key, role: r.role, techId: r.techId,
    passwordHash: '', passwordSalt: '', active: true, nameConfirmed: true,
  }))
  data.googleAllowlist = Object.entries(roles).map(([key, r]) => ({
    id: 'allow_' + key, email: r.email, role: r.role, techId: r.techId,
    name: key, active: true, commissionRate: 0.3,
  }))
  data.jobs = data.jobs.map((job) => ({ ...job, status: 'completed' as const }))
  const job = data.jobs[0]!
  Object.assign(job, { date: '2026-12-29', techId: 'tech_marcus', status: 'started', start: '10:00', jobNumber: 2000 })
  const customer = data.customers.find((c) => c.id === job.customerId)!
  customer.name = 'Mister Brush Test Customer'
  data.techs[0]!.homeAddress = '987 Private Home Lane, Atlanta, GA'
  return data
}

async function setup(postgres = false) {
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-location-'))
  const file = path.join(dir, 'store.json')
  const data = fixture()
  const rows = new Map<string, unknown>([['live', structuredClone(data)]])
  const writes: string[] = []
  const reads: string[] = []
  let version = 1
  const db: Db = {
    async query(sql, params = []) {
      if (sql.includes('schema_migrations')) return { rows: [{ id: 'seen' }], rowCount: 1 }
      if (sql.startsWith('CREATE') || sql.startsWith('ALTER') || ['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 }
      const id = String(params[0])
      if (sql.startsWith('SELECT')) {
        if (sql.includes('document')) reads.push(id)
        if (!rows.has(id)) return { rows: [], rowCount: 0 }
        return { rows: [{ document: structuredClone(rows.get(id)), version }], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO app_document') || sql.includes('UPDATE app_document')) {
        writes.push(id)
        rows.set(id, JSON.parse(String(params[1])))
        if (id === 'live') version += 1
        return { rows: [], rowCount: 1 }
      }
      throw new Error('Unexpected SQL: ' + sql)
    },
    async end() {},
  }
  const store = postgres ? new Store(file, { data, backend: 'postgres', db }) : new Store(file, { data, backend: 'file' })
  const { app } = createApp(file, store)
  const locations = liveLocationsFor(store)
  let clock = Date.parse('2026-12-29T15:00:00Z') // 10:00 AM ET
  locations.now = () => clock
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  async function call(who: string | null, route: string, method = 'GET', body?: unknown) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (who) {
      const r = roles[who]!
      headers.authorization = 'Bearer ' + signGoogleSession(r.email, r.role, secret)
    }
    const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null, text }
  }
  const point = { lat: 33.749, lng: -84.388, accuracy: 12, consent: true }
  return {
    file, store, locations, rows, writes, reads, call, point,
    set: (iso: string) => { clock = Date.parse(iso) },
    advance: (ms: number) => { clock += ms },
    async close() {
      locations.stop()
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

describe('live technician locations', { concurrency: false }, () => {
  const previous = new Map<string, string | undefined>()
  before(() => {
    for (const [key, value] of Object.entries(env)) {
      previous.set(key, process.env[key])
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('only owner and dispatcher see the team; technicians report only themselves', async () => {
    const f = await setup()
    try {
      assert.equal((await f.call(null, '/api/locations')).status, 401)
      assert.equal((await f.call(null, '/api/location', 'POST', f.point)).status, 401)
      assert.equal((await f.call('owner', '/api/location', 'POST', f.point)).status, 403)
      assert.equal((await f.call('dispatcher', '/api/location', 'POST', f.point)).status, 403)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, techId: 'tech_alicia' })).status, 403)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, consent: false })).status, 400)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, lat: 200 })).status, 400)
      const sent = await f.call('tech', '/api/location', 'POST', f.point)
      assert.equal(sent.status, 200, sent.text)
      assert.equal(sent.body.saved, true)

      const denied = await f.call('tech', '/api/locations')
      assert.equal(denied.status, 403)
      assert.equal(denied.text.includes('33.749'), false)
      assert.equal((await f.call('office', '/api/locations')).status, 403)
      for (const who of ['owner', 'dispatcher']) {
        const view = await f.call(who, '/api/locations')
        assert.equal(view.status, 200, view.text)
        const tech = view.body.techs.find((t: { techId: string }) => t.techId === 'tech_marcus')
        assert.equal(tech.position.lat, 33.749)
        assert.equal(tech.position.lng, -84.388)
        assert.equal(tech.job.kind, 'current')
        assert.equal(tech.job.number, 'EAS-2000')
        assert.equal(view.text.includes('987 Private Home Lane'), false)
        assert.equal(view.text.includes('homeLat'), false)
        if (who === 'dispatcher') assert.equal(/mister brush/i.test(view.text), false)
        const other = view.body.techs.find((t: { techId: string }) => t.techId === 'tech_alicia')
        assert.equal(other.position, null)
      }
      const boot = await f.call('other', '/api/bootstrap')
      assert.equal(boot.status, 200)
      assert.equal(boot.body.techLocations, undefined)
      assert.equal(boot.text.includes('2026-12-29T15:00:00.000Z'), false)

      assert.equal((await f.call('tech', '/api/locations/tech_marcus', 'DELETE')).status, 403)
      assert.equal((await f.call('dispatcher', '/api/locations/tech_marcus', 'DELETE')).status, 403)
      assert.equal((await f.call('owner', '/api/locations/tech_marcus?timestamp=wrong', 'DELETE')).status, 409)
      const removed = await f.call('owner', '/api/locations/tech_marcus?timestamp=' + encodeURIComponent('2026-12-29T15:00:00.000Z'), 'DELETE')
      assert.equal(removed.status, 200, removed.text)
      assert.equal(removed.body.removed, true)
      assert.deepEqual(Object.keys(JSON.parse(readFileSync(f.file + '.locations.json', 'utf8')).techs), [])
    } finally { await f.close() }
  })

  test('work hours are 7 AM to 8 PM New York time every day, including daylight saving', async () => {
    const cases: [string, boolean][] = [
      ['2026-12-29T11:59:59Z', false],
      ['2026-12-29T12:00:00Z', true],
      ['2026-12-30T00:59:59Z', true],
      ['2026-12-30T01:00:00Z', false],
      ['2027-07-04T10:59:59Z', false],
      ['2027-07-04T11:00:00Z', true],
      ['2027-07-04T23:59:59Z', true],
      ['2027-07-05T00:00:00Z', false],
    ]
    const f = await setup()
    try {
      for (const [time, allowed] of cases) {
        assert.equal(locationClock(Date.parse(time)).working, allowed, time)
        f.set(time)
        const result = await f.call('tech', '/api/location', 'POST', f.point)
        assert.equal(result.status, allowed ? 200 : 403, time + ': ' + result.text)
      }
    } finally { await f.close() }
  })

  test('throttles pings and saves compact locations separately every few minutes', async () => {
    const f = await setup(true)
    try {
      assert.equal((await f.call('tech', '/api/location', 'POST', f.point)).body.saved, true)
      f.advance(5_000)
      const duplicate = await Promise.all([
        f.call('tech', '/api/location', 'POST', f.point),
        f.call('tech', '/api/location', 'POST', { ...f.point, lat: 33.76 }),
      ])
      for (const result of duplicate) assert.equal(result.body.throttled, true)
      f.advance(15_000)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, lat: 33.7492 })).body.throttled, true)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, lat: 33.751 })).body.saved, true)
      f.advance(60_000)
      assert.equal((await f.call('tech', '/api/location', 'POST', { ...f.point, lat: 33.751 })).body.saved, true)
      assert.deepEqual(f.writes.filter((id) => id === LOCATION_DOCUMENT_ID), [])

      f.advance(5 * 60_000)
      await f.locations.maintain()
      assert.deepEqual(f.writes.filter((id) => id === LOCATION_DOCUMENT_ID), [LOCATION_DOCUMENT_ID])
      const saved = f.rows.get(LOCATION_DOCUMENT_ID) as { day: string; techs: Record<string, { jobId: string; trail: number[][] }> }
      assert.equal(saved.day, '2026-12-29')
      const expected = await f.store.locationHost().snapshot((data) => data.jobs[0]!.id)
      assert.equal(saved.techs.tech_marcus!.jobId, expected)
      assert.equal(saved.techs.tech_marcus!.trail.length, 2)
      assert.equal(existsSync(f.file + '.locations.json'), false)

      // A restart loads the saved positions.
      const { LiveLocations } = await import('./locations.ts')
      const restarted = new LiveLocations(f.store.locationHost())
      restarted.now = f.locations.now
      const view = await restarted.team(false)
      assert.equal(view.techs.find((t) => t.techId === 'tech_marcus')!.position!.lat, 33.751)

      // A full day of movement keeps the trail bounded.
      for (let i = 0; i < 300; i++) {
        f.advance(60_000)
        await f.call('tech', '/api/location', 'POST', { ...f.point, lat: 33.7 + (i % 100) * 0.001 })
      }
      const bounded = await f.locations.team(false)
      assert.ok(bounded.techs.find((t) => t.techId === 'tech_marcus')!.trail.length <= 120)

      const live = f.rows.get('live') as Record<string, unknown>
      assert.equal(live[LOCATION_DOCUMENT_ID], undefined)
      assert.equal(JSON.stringify(live).includes('"trail"'), false)
    } finally { await f.close() }
  })

  test('purges yesterday at New York midnight and keeps only today', async () => {
    const f = await setup()
    try {
      f.set('2026-12-30T00:30:00Z') // Dec 29, 7:30 PM ET
      assert.equal((await f.call('tech', '/api/location', 'POST', f.point)).body.saved, true)
      f.set('2026-12-30T01:00:00Z')
      await f.locations.maintain()
      const evening = JSON.parse(readFileSync(f.file + '.locations.json', 'utf8'))
      assert.equal(Object.keys(evening.techs).length, 1)

      f.set('2026-12-30T05:00:00Z') // Dec 30 midnight ET
      await f.locations.maintain()
      const midnight = JSON.parse(readFileSync(f.file + '.locations.json', 'utf8'))
      assert.deepEqual(midnight, { day: '2026-12-30', techs: {} })
      const team = await f.call('owner', '/api/locations')
      assert.equal(team.body.techs.find((t: { techId: string }) => t.techId === 'tech_marcus').position, null)

      f.set('2026-12-30T12:00:00Z')
      assert.equal((await f.call('tech', '/api/location', 'POST', f.point)).body.saved, true)
      await f.locations.flush()

      // Purging also happens when the server starts after being offline.
      const { LiveLocations } = await import('./locations.ts')
      const restarted = new LiveLocations(f.store.locationHost())
      restarted.now = () => Date.parse('2027-01-01T15:00:00Z')
      await restarted.maintain()
      assert.deepEqual(JSON.parse(readFileSync(f.file + '.locations.json', 'utf8')), { day: '2027-01-01', techs: {} })
    } finally { await f.close() }
  })
})
