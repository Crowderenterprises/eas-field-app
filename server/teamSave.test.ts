import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import { Store } from './store.ts'

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: async () => {
          await new Promise<void>((done, reject) => server.close((err) => (err ? reject(err) : done())))
          await store.close()
        },
      })
    })
  })
}

describe('Team save and 100% owner commission', { concurrency: false }, () => {
  test('commission accepts 0% through 100%, rejects >100% or <0%, and persists name + commission across restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-team-save-'))
    const file = path.join(dir, 'store.json')
    const seed = new Store(file)
    await seed.bootstrap()
    await seed.close()

    const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
    const first = await listen(file)
    try {
      const base = `http://127.0.0.1:${first.port}`
      const ok100 = await fetch(`${base}/api/techs/tech_marcus`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ name: 'Ben', commissionPercent: 100 }),
      })
      assert.equal(ok100.status, 200)
      const saved = await ok100.json() as { name: string; commissionRate: number }
      assert.equal(saved.name, 'Ben')
      assert.equal(saved.commissionRate, 1)

      const over = await fetch(`${base}/api/techs/tech_marcus`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ commissionPercent: 101 }),
      })
      assert.equal(over.status, 400)

      const under = await fetch(`${base}/api/techs/tech_marcus`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ commissionPercent: -1 }),
      })
      assert.equal(under.status, 400)

      const payRule100 = await fetch(`${base}/api/pay-admin/tech_marcus`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ payMode: 'percent', commissionPercent: 100, tipsEnabled: true, tipSplit: 'tech', tipTechShare: 1 }),
      })
      assert.equal(payRule100.status, 200)
    } finally {
      await first.close()
    }

    // Restart and verify persisted
    const second = await listen(file)
    try {
      const boot = await fetch(`http://127.0.0.1:${second.port}/api/bootstrap`, { headers: owner })
      const body = await boot.json() as { techs: { id: string; name: string; commissionRate: number }[] }
      const ben = body.techs.find((t) => t.id === 'tech_marcus')
      assert.equal(ben?.name, 'Ben')
      assert.equal(ben?.commissionRate, 1)
    } finally {
      await second.close()
    }
  })
})
