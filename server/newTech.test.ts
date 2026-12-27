import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { signGoogleSession } from './googleSession.ts'
import type { StoreData } from '../shared/types.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      })
    })
    void store
  })
}

describe('new allowed technician', () => {
  test('adding Ben puts him on the snapshot and a job can be assigned before he signs in', async () => {
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
      ALLOWED_USERS: process.env.ALLOWED_USERS,
      DISPATCHER_GOOGLE_EMAIL: process.env.DISPATCHER_GOOGLE_EMAIL,
    }
    process.env.AUTH_MODE = 'google'
    process.env.SAMPLE_DATA = 'on'
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    process.env.SESSION_SECRET = 'session-secret-test'
    process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
    process.env.DISPATCHER_GOOGLE_EMAIL = 'naomi.sample@example.com'
    delete process.env.ALLOWED_USERS

    const admin = readFileSync(path.join(root, 'src/admin.tsx'), 'utf8')
    assert.match(admin, /reload\(\)\.then\(\(\) => load\(\)\)/)

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-new-tech-'))
    const file = path.join(dir, 'store.json')
    const ownerToken = signGoogleSession('owner.sample@example.com', 'owner', 'session-secret-test')
    const dispatcherToken = signGoogleSession('naomi.sample@example.com', 'dispatcher', 'session-secret-test')
    let { port, close } = await listen(file)
    const auth = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })

    try {
      const added = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth(ownerToken),
        body: JSON.stringify({
          email: 'ben.sample@example.com',
          role: 'technician',
          name: 'Ben',
          techId: null,
          commissionPercent: 30,
        }),
      })
      assert.equal(added.status, 200)
      const saved = await added.json() as { techId: string | null }
      assert.equal(saved.techId, 'tech_ben')

      const again = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth(ownerToken),
        body: JSON.stringify({
          email: 'ben.sample@example.com',
          role: 'technician',
          name: 'Ben',
          techId: null,
          commissionPercent: 30,
        }),
      })
      assert.equal(again.status, 200)
      assert.equal((await again.json() as { techId: string | null }).techId, 'tech_ben')

      const boot = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: auth(ownerToken) })
      assert.equal(boot.status, 200)
      const snapshot = await boot.json() as { techs: { id: string; name: string; active: boolean }[]; jobs: { id: string; techId: string | null }[] }
      const ben = snapshot.techs.find((tech) => tech.id === 'tech_ben')
      assert.equal(ben?.name, 'Ben')
      assert.equal(ben?.active, true)
      assert.equal(snapshot.techs.filter((tech) => tech.name === 'Ben').length, 1)

      const dispatchBoot = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: auth(dispatcherToken) })
      assert.equal(dispatchBoot.status, 200)
      const dispatchSnap = await dispatchBoot.json() as { techs: { id: string; name: string }[] }
      assert.equal(dispatchSnap.techs.some((tech) => tech.id === 'tech_ben' && tech.name === 'Ben'), true)

      const job = snapshot.jobs.find((entry) => entry.id === 'job_malik') ?? snapshot.jobs.find((entry) => !entry.techId)
      assert.ok(job)
      const assigned = await fetch(`http://127.0.0.1:${port}/api/jobs/${job.id}`, {
        method: 'PATCH',
        headers: auth(ownerToken),
        body: JSON.stringify({ techId: 'tech_ben' }),
      })
      assert.equal(assigned.status, 200)
      const updated = await assigned.json() as { techId: string | null }
      assert.equal(updated.techId, 'tech_ben')

      await close()

      const stored = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      stored.techs = stored.techs.filter((tech) => tech.id !== 'tech_ben')
      writeFileSync(file, JSON.stringify(stored))

      ;({ port, close } = await listen(file))
      const restarted = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: auth(ownerToken) })
      assert.equal(restarted.status, 200)
      const afterRestart = await restarted.json() as { techs: { id: string; name: string; active: boolean }[]; jobs: { id: string; techId: string | null }[] }
      assert.equal(afterRestart.techs.some((tech) => tech.id === 'tech_ben' && tech.name === 'Ben' && tech.active), true)
      assert.equal(afterRestart.jobs.find((entry) => entry.id === job.id)?.techId, 'tech_ben')
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
