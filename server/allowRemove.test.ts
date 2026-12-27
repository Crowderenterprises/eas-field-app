import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { StoreData } from '../shared/types.ts'
import { techAssignable, techShowsOnDispatch } from '../shared/dispatchBoard.ts'
import { runAs } from './access.ts'
import { createApp } from './app.ts'
import { signGoogleSession } from './googleSession.ts'
import { Store } from './store.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; store: Store; close: () => Promise<void> }>((resolve) => {
    server.once('listening', () => {
      const port = (server.address() as AddressInfo).port
      resolve({
        port,
        store,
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

describe('allowed users, dispatch columns, and unused technicians', { concurrency: false }, () => {
  test('Remove asks first, hides the row, and Dispatch skips idle archived techs', () => {
    const admin = readFileSync(path.join(root, 'src/admin.tsx'), 'utf8')
    const office = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    assert.match(admin, /window\.confirm\(`Remove \$\{row\.email\} from allowed users/)
    assert.match(admin, /current\.filter\(\(item\) => item\.email !== row\.email\)/)
    assert.match(admin, /rows\.filter\(\(row\) => row\.active \|\| row\.locked\)/)
    assert.doesNotMatch(admin, /disabled'/)
    assert.match(admin, /window\.confirm\(`Delete \$\{tech\.name\}/)
    assert.match(admin, /\/api\/techs\/\$\{tech\.id\}\/delete/)
    assert.match(office, /techShowsOnDispatch\(tech, jobs\)/)
    assert.match(office, /techAssignable\(tech, job\.techId\)/)

    const idle = { id: 'tech_old', active: false }
    const busy = { id: 'tech_busy', active: false }
    const live = { id: 'tech_live', active: true }
    const dayJobs = [{ techId: 'tech_busy' }, { techId: null }]
    assert.equal(techShowsOnDispatch(idle, dayJobs), false)
    assert.equal(techShowsOnDispatch(busy, dayJobs), true)
    assert.equal(techShowsOnDispatch(live, dayJobs), true)
    assert.equal(techAssignable(idle, 'tech_busy'), false)
    assert.equal(techAssignable(busy, 'tech_busy'), true)
    assert.equal(techAssignable(live, null), true)
  })

  test('Remove takes the allowed user off the list, keeps the audit row, and clears that session', async () => {
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
      ALLOWED_USERS: process.env.ALLOWED_USERS,
    }
    process.env.AUTH_MODE = 'google'
    process.env.SAMPLE_DATA = 'on'
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    process.env.SESSION_SECRET = 'session-secret-test'
    process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
    process.env.ALLOWED_USERS = JSON.stringify([
      { email: 'pat.sample@example.com', role: 'technician', name: 'Pat Lee', commissionRate: 0.3, active: true },
    ])
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-allow-remove-'))
    const file = path.join(dir, 'store.json')
    const ownerToken = signGoogleSession('owner.sample@example.com', 'owner', 'session-secret-test')
    const techToken = signGoogleSession('pat.sample@example.com', 'technician', 'session-secret-test')
    let { port, store, close } = await listen(file)
    try {
      await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, async () => {
        await store.ensureAllowedUsers()
      })
      const signedIn = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(signedIn.status, 200)
      await close()

      const saved = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      const user = saved.users.find((row) => row.username === 'pat.sample@example.com')
      assert.ok(user)
      saved.sessions.push({
        id: 'sess_pat',
        userId: user!.id,
        tokenHash: 'pat-session-hash',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      writeFileSync(file, JSON.stringify(saved))

      ;({ port, store, close } = await listen(file))
      const auth = { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' }
      const before = await j(`http://127.0.0.1:${port}/api/auth/google/allowlist`, { headers: auth })
      assert.equal(before.status, 200)
      assert.equal((before.body.users as { email: string }[]).some((row) => row.email === 'pat.sample@example.com'), true)

      const removed = await j(`http://127.0.0.1:${port}/api/auth/google/allowlist/remove`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'pat.sample@example.com' }),
      })
      assert.equal(removed.status, 200)
      const listed = await j(`http://127.0.0.1:${port}/api/auth/google/allowlist`, { headers: auth })
      assert.equal((listed.body.users as { email: string; active: boolean }[]).some((row) => row.email === 'pat.sample@example.com'), false)
      assert.equal(String(listed.body.allowedUsersJson).includes('pat.sample@example.com'), false)

      const denied = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { authorization: `Bearer ${techToken}` } })
      assert.equal(denied.status, 401)
      assert.equal(await store.viewerForToken(techToken), null)

      const after = JSON.parse(readFileSync(file, 'utf8')) as StoreData
      const kept = after.googleAllowlist.find((row) => row.email === 'pat.sample@example.com')
      assert.equal(kept?.active, false)
      assert.equal(after.users.find((row) => row.username === 'pat.sample@example.com')?.active, false)
      assert.equal(after.sessions.some((session) => session.userId === user!.id), false)

      const again = await j(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'pat.sample@example.com', role: 'technician', name: 'Pat Lee', commissionPercent: 30 }),
      })
      assert.equal(again.status, 200)
      const restored = await j(`http://127.0.0.1:${port}/api/auth/google/allowlist`, { headers: auth })
      assert.equal((restored.body.users as { email: string }[]).some((row) => row.email === 'pat.sample@example.com'), true)
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('a technician with no jobs and no payouts can be deleted, and one with either cannot', async () => {
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    delete process.env.AUTH_MODE
    process.env.SAMPLE_DATA = 'on'
    delete process.env.DATABASE_URL
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-delete-tech-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
    const base = `http://127.0.0.1:${port}`
    try {
      const added = await j(`${base}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ email: 'idle.sample@example.com', role: 'technician', name: 'Idle Tech', commissionPercent: 30, createNew: true }),
      })
      assert.equal(added.status, 200)
      const techId = String(added.body.techId)
      const blockedUser = await j(`${base}/api/techs/${techId}/delete`, { method: 'POST', headers: owner, body: '{}' })
      assert.equal(blockedUser.status, 400)
      assert.match(String(blockedUser.body.error), /allowed user/)

      const removed = await j(`${base}/api/auth/google/allowlist/remove`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ email: 'idle.sample@example.com' }),
      })
      assert.equal(removed.status, 200)

      const boot = await j(`${base}/api/bootstrap`, { headers: owner })
      const job = (boot.body.jobs as { id: string; techId: string | null }[]).find((entry) => entry.techId)
      assert.ok(job)
      const assigned = await j(`${base}/api/jobs/${job!.id}`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ techId }),
      })
      assert.equal(assigned.status, 200)
      const blockedJobs = await j(`${base}/api/techs/${techId}/delete`, { method: 'POST', headers: owner, body: '{}' })
      assert.equal(blockedJobs.status, 400)
      assert.match(String(blockedJobs.body.error), /no jobs and no payouts/)

      const moved = await j(`${base}/api/jobs/${job!.id}`, {
        method: 'PATCH',
        headers: owner,
        body: JSON.stringify({ techId: job!.techId }),
      })
      assert.equal(moved.status, 200)
      const payout = await j(`${base}/api/payouts`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ techId, amount: 10, note: 'Test payout' }),
      })
      assert.equal(payout.status, 200)
      const blockedPay = await j(`${base}/api/techs/${techId}/delete`, { method: 'POST', headers: owner, body: '{}' })
      assert.equal(blockedPay.status, 400)
      assert.match(String(blockedPay.body.error), /no jobs and no payouts/)

      const spare = await j(`${base}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ email: 'spare.sample@example.com', role: 'technician', name: 'Spare Tech', commissionPercent: 30, createNew: true }),
      })
      assert.equal(spare.status, 200)
      const spareId = String(spare.body.techId)
      const spareRemoved = await j(`${base}/api/auth/google/allowlist/remove`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ email: 'spare.sample@example.com' }),
      })
      assert.equal(spareRemoved.status, 200)
      const deleted = await j(`${base}/api/techs/${spareId}/delete`, { method: 'POST', headers: owner, body: '{}' })
      assert.equal(deleted.status, 200)
      assert.equal(deleted.body.deleted, true)
      const after = await j(`${base}/api/bootstrap`, { headers: owner })
      assert.equal((after.body.techs as { id: string }[]).some((tech) => tech.id === spareId), false)

      const ownerBlocked = await j(`${base}/api/techs/tech_crowder/delete`, { method: 'POST', headers: owner, body: '{}' })
      assert.equal(ownerBlocked.status, 400)
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
