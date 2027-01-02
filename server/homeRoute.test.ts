import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { stripHomeKeys } from '../shared/homePrivacy.ts'
import {
  estimateMatrix,
  lastStopNearestHome,
  nearestNeighborOrder,
  timesConflict,
  type OptimizeStop,
} from '../shared/routeOptimize.ts'
import { createApp } from './app.ts'
import { pdfPlainText } from './estimatePdf.ts'
import { resetRouteLookup, setRouteFetch } from './routeLookup.ts'
import { SAMPLE_HOMES } from './seed.ts'

function listen(file: string) {
  const { app } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
  })
}

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) as Record<string, unknown> : { raw: text }
  return { status: res.status, body, text }
}

const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const marcus = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
const alicia = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_alicia' }

function homeHits(value: unknown): string[] {
  const text = JSON.stringify(value)
  return ['homeAddress', 'homeLat', 'homeLng', 'Sample home'].filter((needle) => text.includes(needle))
}

describe('tech home base routing', { concurrency: false }, () => {
  test('heuristic order ends at the stop nearest home and time windows stay put', () => {
    const home = { lat: 33.86, lng: -84.46 }
    const stops: OptimizeStop[] = [
      { id: 'far', lat: 33.93, lng: -84.38, start: '08:00', end: '10:00' },
      { id: 'near', lat: 33.85, lng: -84.45, start: '11:00', end: '12:30' },
      { id: 'mid', lat: 33.78, lng: -84.38, start: '14:00', end: '15:30' },
    ]
    const matrix = estimateMatrix([home, ...stops])
    const order = nearestNeighborOrder(home, stops, matrix)
    assert.equal(order[order.length - 1], 'near')
    assert.equal(lastStopNearestHome(home, stops, order), true)
    assert.equal(timesConflict(stops, ['near', 'far', 'mid'], matrix, home), true)
    assert.equal(timesConflict(stops, ['far', 'near', 'mid'], matrix, home), false)
  })

  test('home stays private and optimize respects booked times', async () => {
    resetRouteLookup()
    setRouteFetch(async () => new Response('no', { status: 502 }))
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-home-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const ownerBoot = await j(`${base}/api/bootstrap`, { headers: owner })
      const ownerTechs = ownerBoot.body.techs as { id: string; homeAddress?: string; homeLat?: number }[]
      assert.equal(ownerTechs.find((tech) => tech.id === 'tech_marcus')?.homeAddress, SAMPLE_HOMES.tech_marcus.homeAddress)
      assert.equal(ownerTechs.find((tech) => tech.id === 'tech_alicia')?.homeLat, SAMPLE_HOMES.tech_alicia.homeLat)

      const dispatcherBoot = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      // The dispatcher never receives a tech's home street address (owner privacy, Dec 28, 2026).
      assert.equal((dispatcherBoot.body.techs as { homeAddress?: string }[]).some((tech) => tech.homeAddress != null), false)
      for (const home of Object.values(SAMPLE_HOMES)) assert.equal(dispatcherBoot.text.includes(home.homeAddress), false)

      const officeBoot = await j(`${base}/api/bootstrap`, { headers: office })
      assert.deepEqual(homeHits(officeBoot.body), [])
      const officeAdmin = await j(`${base}/api/pay-admin`, { headers: office })
      assert.deepEqual(homeHits(officeAdmin.body), [])

      const marcusBoot = await j(`${base}/api/bootstrap`, { headers: marcus })
      const marcusTechs = marcusBoot.body.techs as { id: string; homeAddress?: string }[]
      assert.equal(marcusTechs.length, 1)
      assert.equal(marcusTechs[0]?.homeAddress, SAMPLE_HOMES.tech_marcus.homeAddress)
      assert.equal(marcusBoot.text.includes(SAMPLE_HOMES.tech_alicia.homeAddress), false)
      assert.equal(marcusBoot.text.includes(SAMPLE_HOMES.tech_devin.homeAddress), false)
      const identities = marcusBoot.body.demoIdentities as { id: string }[]
      assert.deepEqual(identities.map((row) => row.id).sort(), ['tech_alicia', 'tech_devin', 'tech_marcus'])

      const aliciaBoot = await j(`${base}/api/bootstrap`, { headers: alicia })
      assert.equal(aliciaBoot.text.includes(SAMPLE_HOMES.tech_marcus.homeAddress), false)
      assert.equal((aliciaBoot.body.techs as { homeAddress?: string }[])[0]?.homeAddress, SAMPLE_HOMES.tech_alicia.homeAddress)

      const boot = await j(`${base}/api/bootstrap`, { headers: office })
      const helen = (boot.body.jobs as { id: string }[]).find((job) => job.id === 'job_helen')
      assert.ok(helen)
      const links = boot.body.links as { token: string; jobId: string }[]
      const token = links.find((link) => link.jobId === 'job_helen')?.token
      if (token) {
        const pay = await j(`${base}/api/pay/${token}`)
        assert.deepEqual(homeHits(pay.body), [])
      }

      const today = String(ownerBoot.body.today)
      const before = (ownerBoot.body.jobs as { id: string; start: string; techId: string; date: string }[])
        .filter((job) => job.techId === 'tech_marcus' && job.date === today)
      const suggestion = await j(`${base}/api/dispatch/optimize?techId=tech_marcus&date=${today}`, { headers: dispatcher })
      assert.equal(suggestion.status, 200)
      assert.equal(suggestion.body.endsNearHome, true)
      const suggested = suggestion.body.jobIds as string[]
      const lastId = suggested[suggested.length - 1]
      const customers = ownerBoot.body.customers as { id: string; lat: number; lng: number }[]
      const jobs = ownerBoot.body.jobs as { id: string; customerId: string }[]
      const home = SAMPLE_HOMES.tech_marcus
      const distance = (jobId: string) => {
        const job = jobs.find((entry) => entry.id === jobId)
        const customer = customers.find((entry) => entry.id === job?.customerId)
        const dLat = (customer?.lat ?? 0) - home.homeLat
        const dLng = (customer?.lng ?? 0) - home.homeLng
        return dLat * dLat + dLng * dLng
      }
      assert.equal(suggested.every((id) => distance(id) + 1e-9 >= distance(lastId)), true)

      const timeOrder = before.slice().sort((a, b) => a.start.localeCompare(b.start)).map((job) => job.id)
      if (suggested.join() !== timeOrder.join()) assert.equal(suggestion.body.timesConflict, true)
      if (suggestion.body.timesConflict) {
        const denied = await j(`${base}/api/dispatch/optimize/accept`, {
          method: 'POST',
          headers: dispatcher,
          body: JSON.stringify({ techId: 'tech_marcus', date: today }),
        })
        assert.equal(denied.status, 400)
        const after = await j(`${base}/api/bootstrap`, { headers: owner })
        const starts = (after.body.jobs as { id: string; start: string }[])
        for (const job of before) assert.equal(starts.find((entry) => entry.id === job.id)?.start, job.start)
      }

      const officeOptimize = await j(`${base}/api/dispatch/optimize?techId=tech_marcus&date=${today}`, { headers: office })
      assert.equal(officeOptimize.status, 403)
      const techOptimize = await j(`${base}/api/dispatch/optimize?techId=tech_marcus&date=${today}`, { headers: marcus })
      assert.equal(techOptimize.status, 403)

      const officeHome = await j(`${base}/api/techs/tech_marcus/home`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ homeAddress: '100 Main St, Atlanta, GA' }),
      })
      assert.equal(officeHome.status, 403)

      const search = await j(`${base}/api/office/customers?q=Jordan`, { headers: office })
      assert.equal(search.status, 200)
      assert.deepEqual(homeHits(search.body), [])
      const hints = await j(`${base}/api/office/assign-hints?jobId=job_jordan`, { headers: office })
      assert.equal(hints.status, 200)
      assert.deepEqual(homeHits(hints.body), [])
      const drives = (hints.body.techs as { hint: string; techId: string }[]) ?? []
      assert.equal(drives.some((row) => row.techId === 'tech_marcus' && row.hint.includes('min')), true)

      const invoiceJob = await j(`${base}/api/jobs/job_helen/document?kind=invoice`, { headers: owner })
      if (invoiceJob.status === 200 && invoiceJob.body.pdfBase64) {
        const text = pdfPlainText(Buffer.from(String(invoiceJob.body.pdfBase64), 'base64'))
        assert.equal(text.includes('Sample home'), false)
      }
    } finally {
      await close()
      resetRouteLookup()
    }
  })

  test('owner can save a home and the demo picker lists every identity', async () => {
    resetRouteLookup()
    setRouteFetch(async (input) => {
      const url = String(input)
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(JSON.stringify([{ lat: '33.75', lon: '-84.39' }]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('no', { status: 502 })
    })
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-home-save-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const saved = await j(`${base}/api/techs/tech_marcus/home`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ homeAddress: 'Sample lookup · Midtown Atlanta' }),
      })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.homeLat, 33.75)
      const officeBoot = await j(`${base}/api/bootstrap`, { headers: office })
      assert.equal(officeBoot.text.includes('Sample lookup'), false)
      const stripped = stripHomeKeys({ homeAddress: 'secret', nested: { homeLat: 1 } }) as { nested: Record<string, unknown> }
      assert.equal('homeAddress' in stripped, false)
      assert.equal('homeLat' in stripped.nested, false)
    } finally {
      await close()
      resetRouteLookup()
    }

    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const css = readFileSync(path.join(root, 'src/styles.css'), 'utf8')
    assert.match(ui, /Office \(Owner\)/)
    assert.match(ui, /Naomi \(Dispatcher\)/)
    assert.match(ui, /demoIdentities/)
    assert.match(ui, /createPortal/)
    assert.match(css, /max-height: min\(85dvh, 100%\)/)
    assert.match(css, /overflow-y: auto/)
    assert.match(css, /-webkit-overflow-scrolling: touch/)
    assert.match(css, /overscroll-behavior: contain/)
  })
})
