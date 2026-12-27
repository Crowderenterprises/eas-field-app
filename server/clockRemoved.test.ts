import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import type { StoreData } from '../shared/types.ts'
import { scopeStore } from './access.ts'
import { createApp } from './app.ts'
import { createSeed } from './seed.ts'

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

describe('commission pay without a clock', () => {
  test('clock routes are gone and an older save with time entries still opens', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-clock-'))
    const file = path.join(dir, 'store.json')
    const stale = createSeed('2026-12-26') as StoreData
    stale.timeEntries = [
      { id: 'time_old', techId: 'tech_marcus', inAt: '2026-12-26T12:42:00.000Z', outAt: null },
    ]
    writeFileSync(file, JSON.stringify(stale))
    const { port, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    try {
      const clock = await fetch(`${base}/api/clock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ techId: 'tech_marcus', action: 'in' }),
      })
      assert.equal(clock.status, 404)

      const boot = await fetch(`${base}/api/bootstrap`)
      assert.equal(boot.status, 200)
      const body = await boot.json() as StoreData
      assert.ok(body.jobs.some((job) => job.id === 'job_jordan'))
      const marcus = scopeStore(body, { role: 'technician', techId: 'tech_marcus', name: 'Marcus Hale' })
      assert.deepEqual(marcus.timeEntries, [])

      const saved = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      assert.equal(saved.timeEntries[0]?.id, 'time_old')
    } finally {
      await close()
    }
  })
})
