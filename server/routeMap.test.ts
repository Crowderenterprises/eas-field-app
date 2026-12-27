import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import {
  attachStopIds,
  formatDriveSummary,
  formatDuration,
  inMetroAtlanta,
  legLabels,
  parseCoordList,
  parseOsrm,
  routeCacheKey,
  straightPlan,
  type RouteStop,
} from '../shared/routeMap.ts'
import { createApp } from './app.ts'
import { lookupCustomerGeocode, lookupGeocode, lookupRoute, resetRouteLookup, setRouteFetch } from './routeLookup.ts'
import { createSeed } from './seed.ts'

const stops: RouteStop[] = [
  { id: 'job_jordan', label: '1', lat: 33.849, lng: -84.429 },
  { id: 'job_priya', label: '2', lat: 33.77, lng: -84.353 },
  { id: 'job_owen_today', label: '3', lat: 33.782, lng: -84.383 },
  { id: 'job_paul_today', label: '4', lat: 33.768, lng: -84.37 },
]

const osrmBody = {
  code: 'Ok',
  routes: [{
    distance: 18000,
    duration: 1500,
    geometry: {
      type: 'LineString',
      coordinates: [[-84.429, 33.849], [-84.4, 33.81], [-84.353, 33.77]],
    },
    legs: [
      { distance: 9000, duration: 700 },
      { distance: 4000, duration: 360 },
      { distance: 5000, duration: 440 },
    ],
  }],
}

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

describe('route map helpers', () => {
  test('sample customers keep metro-Atlanta coordinates and Marcus has four stops today', () => {
    const data = createSeed('2026-12-16')
    for (const customer of data.customers) {
      assert.equal(inMetroAtlanta(customer.lat, customer.lng), true, customer.id)
    }
    const marcus = data.jobs
      .filter((job) => job.date === data.anchorDate && job.techId === 'tech_marcus')
      .sort((a, b) => a.start.localeCompare(b.start))
    assert.deepEqual(marcus.map((job) => job.id), ['job_jordan', 'job_priya', 'job_owen_today', 'job_paul_today'])
    const points = marcus.map((job) => data.customers.find((customer) => customer.id === job.customerId))
    assert.equal(new Set(points.map((customer) => `${customer?.lat},${customer?.lng}`)).size, 4)
  })

  test('OSRM geometry becomes a driving plan and a bad body falls back', () => {
    const plan = parseOsrm(osrmBody, stops)
    assert.ok(plan)
    assert.equal(plan.source, 'osrm')
    assert.deepEqual(plan.coordinates[0], [33.849, -84.429])
    assert.equal(plan.legs.length, 3)
    assert.equal(formatDriveSummary(plan), '25 min · 11 mi driving')
    assert.equal(legLabels(attachStopIds(plan, stops), stops).job_priya, '12 min · 5.6 mi from 1')
    const serverLegs = { ...plan, legs: plan.legs.map((leg, index) => ({ ...leg, fromId: `p${index}`, toId: `p${index + 1}` })) }
    assert.equal(legLabels(serverLegs, stops).job_priya, undefined)
    assert.equal(legLabels(attachStopIds(serverLegs, stops), stops).job_priya, '12 min · 5.6 mi from 1')
    assert.equal(parseOsrm({ code: 'NoRoute' }, stops), null)
    const straight = straightPlan(stops)
    assert.equal(straight.source, 'straight')
    assert.deepEqual(straight.coordinates, stops.map((stop) => [stop.lat, stop.lng]))
    assert.match(formatDriveSummary(straight), /Straight-line order/)
    assert.equal(formatDuration(90), '2 min')
    assert.equal(parseCoordList('-84.429,33.849;-84.353,33.77')?.length, 2)
    assert.equal(parseCoordList('nope'), null)
    assert.equal(routeCacheKey(stops), '-84.42900,33.84900;-84.35300,33.77000;-84.38300,33.78200;-84.37000,33.76800')
  })

  test('route and geocode lookups cache the free responses', async () => {
    resetRouteLookup()
    let calls = 0
    setRouteFetch(async (input) => {
      calls += 1
      const url = String(input)
      if (url.includes('/route/v1/driving/')) {
        return new Response(JSON.stringify(osrmBody), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(JSON.stringify([{ lat: '33.782', lon: '-84.383' }]), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    })
    const coords = routeCacheKey(stops)
    const first = await lookupRoute(coords)
    const second = await lookupRoute(coords)
    assert.equal(first.source, 'osrm')
    assert.equal(second.distanceM, first.distanceM)
    const point = await lookupGeocode('1080 Peachtree St NE, Atlanta, GA 30309')
    const again = await lookupGeocode('1080 Peachtree St NE, Atlanta, GA 30309')
    assert.deepEqual(point, { lat: 33.782, lng: -84.383 })
    assert.deepEqual(again, point)
    assert.equal(calls, 2)
    resetRouteLookup()
  })

  test('a street miss falls back to the city and stays approximate', async () => {
    resetRouteLookup()
    setRouteFetch(async (input) => {
      const url = String(input)
      if (url.includes('nominatim.openstreetmap.org') && url.includes('Cumming') && !url.includes('Bramblett')) {
        return new Response(JSON.stringify([{ lat: '34.207', lon: '-84.140' }]), { status: 200 })
      }
      if (url.includes('nominatim.openstreetmap.org')) return new Response(JSON.stringify([]), { status: 200 })
      if (url.includes('geocoding.geo.census.gov')) {
        return new Response(JSON.stringify({ result: { addressMatches: [] } }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    })
    const point = await lookupCustomerGeocode({
      address: '1370 Doctor Bramblett Road, Cumming, GA',
      city: 'Cumming',
      state: 'GA',
    })
    assert.equal(point.approximate, true)
    assert.equal(point.lat, 34.207)
    assert.equal(point.lng, -84.14)
    resetRouteLookup()
  })

  test('the route endpoint rejects a bad point list', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-route-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const bad = await fetch(`http://127.0.0.1:${port}/api/route?coords=nope`)
      assert.equal(bad.status, 400)
      const body = await bad.json() as { error?: string }
      assert.match(body.error ?? '', /two map points/)
    } finally {
      await close()
    }
  })
})
