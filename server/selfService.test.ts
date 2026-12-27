import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { runAs } from './access.ts'
import { createApp } from './app.ts'
import { signGoogleSession } from './googleSession.ts'
import { Store } from './store.ts'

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

function signToken(privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], claims: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
  return `${header}.${body}.${signature}`
}

describe('self-service polish', { concurrency: false }, () => {
  test('a refused Google sign-in records the email and time for the owner', async () => {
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
    delete process.env.ALLOWED_USERS
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    jwk.kid = 'google-test'
    const now = Math.floor(Date.now() / 1000)
    const fetchFor = (email: string): typeof fetch => async (input) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        const token = signToken(privateKey, {
          iss: 'https://accounts.google.com',
          aud: 'google-client-test',
          exp: now + 600,
          email,
          email_verified: true,
          name: 'Stranger',
          sub: `google-${email}`,
        })
        return new Response(JSON.stringify({ id_token: token }), { status: 200 })
      }
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      return new Response('no', { status: 500 })
    }
    const store = new Store(path.join(mkdtempSync(path.join(tmpdir(), 'eas-refuse-')), 'store.json'))
    try {
      await assert.rejects(
        () => store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('stranger.sample@example.com')),
        (error: unknown) => error instanceof Error && error.message.includes("isn't set up") && (error as { email?: string }).email === 'stranger.sample@example.com',
      )
      const rows = await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, () => store.auditLog())
      const refused = rows.find((row) => row.action === 'sign_in_refused')
      assert.equal(refused?.detail.includes('stranger.sample@example.com'), true)
      assert.equal(Boolean(refused?.at), true)
    } finally {
      await store.close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('allowed users can change email, reuse a matching tech, and merge a duplicate', async () => {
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
    delete process.env.ALLOWED_USERS
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-allow-edit-'))
    const file = path.join(dir, 'store.json')
    const ownerToken = signGoogleSession('owner.sample@example.com', 'owner', 'session-secret-test')
    const { port, close } = await listen(file)
    const auth = { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' }
    try {
      const added = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'lee.sample@example.com', role: 'technician', name: 'Lee Self', commissionPercent: 30 }),
      })
      assert.equal(added.status, 200)
      const saved = await added.json() as { techId: string }
      const renamed = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist/email`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ from: 'lee.sample@example.com', to: 'lee.updated@example.com' }),
      })
      assert.equal(renamed.status, 200)
      const removed = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist/remove`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'lee.updated@example.com' }),
      })
      assert.equal(removed.status, 200)
      const again = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'lee.updated@example.com', role: 'technician', name: 'Lee Self', commissionPercent: 30 }),
      })
      assert.equal(again.status, 200)
      assert.equal((await again.json() as { techId: string }).techId, saved.techId)

      const duplicate = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'other.lee@example.com', role: 'technician', name: 'Lee Self', commissionPercent: 30 }),
      })
      assert.equal(duplicate.status, 409)
      const conflict = await duplicate.json() as { matches: { id: string }[] }
      assert.equal(conflict.matches.some((row) => row.id === saved.techId), true)
      const reused = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'other.lee@example.com', role: 'technician', name: 'Lee Self', commissionPercent: 30, reuseTechId: saved.techId }),
      })
      assert.equal(reused.status, 200)
      assert.equal((await reused.json() as { techId: string }).techId, saved.techId)

      const extra = await fetch(`http://127.0.0.1:${port}/api/auth/google/allowlist`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ email: 'dup.lee@example.com', role: 'technician', name: 'Lee Copy', commissionPercent: 30, createNew: true }),
      })
      assert.equal(extra.status, 200)
      const copy = await extra.json() as { techId: string }
      const boot = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: auth })
      const snapshot = await boot.json() as { jobs: { id: string; techId: string | null }[] }
      const job = snapshot.jobs.find((entry) => entry.techId)
      assert.ok(job)
      const assigned = await fetch(`http://127.0.0.1:${port}/api/jobs/${job!.id}`, {
        method: 'PATCH',
        headers: auth,
        body: JSON.stringify({ techId: copy.techId }),
      })
      assert.equal(assigned.status, 200)
      const merged = await fetch(`http://127.0.0.1:${port}/api/techs/merge`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ fromTechId: copy.techId, toTechId: saved.techId }),
      })
      assert.equal(merged.status, 200)
      assert.equal((await merged.json() as { moved: number }).moved >= 1, true)
      const after = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: auth })
      const next = await after.json() as { jobs: { id: string; techId: string | null }[]; techs: { id: string; active: boolean }[] }
      assert.equal(next.jobs.find((entry) => entry.id === job!.id)?.techId, saved.techId)
      assert.equal(next.techs.find((tech) => tech.id === copy.techId)?.active, false)
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  test('any signed-in role can report a problem and only the owner can read reports and errors', async () => {
    const previous = {
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      DATABASE_URL: process.env.DATABASE_URL,
    }
    process.env.SAMPLE_DATA = 'on'
    delete process.env.DATABASE_URL
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-report-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const tech = await fetch(`http://127.0.0.1:${port}/api/problem-reports`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' },
        body: JSON.stringify({
          message: 'The week view did not refresh.',
          page: '/week',
          appVersion: '0.1.0',
          clientErrors: [{ at: '2026-12-27T12:00:00.000Z', message: 'boom', page: '/week' }],
        }),
      })
      assert.equal(tech.status, 200)
      const hidden = await fetch(`http://127.0.0.1:${port}/api/problem-reports`, { headers: { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' } })
      assert.equal(hidden.status, 403)
      const owner = await fetch(`http://127.0.0.1:${port}/api/problem-reports`, { headers: { 'x-demo-role': 'owner' } })
      assert.equal(owner.status, 200)
      const reports = await owner.json() as { message: string; page: string; appVersion: string; role: string; clientErrors: { message: string }[] }[]
      assert.equal(reports[0]?.message, 'The week view did not refresh.')
      assert.equal(reports[0]?.page, '/week')
      assert.equal(reports[0]?.appVersion, '0.1.0')
      assert.equal(reports[0]?.role, 'technician')
      assert.equal(reports[0]?.clientErrors[0]?.message, 'boom')

      const logged = await fetch(`http://127.0.0.1:${port}/api/client-errors`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Uncaught sample', page: '/today', stack: 'Error: Uncaught sample' }),
      })
      assert.equal(logged.status, 200)
      const techErrors = await fetch(`http://127.0.0.1:${port}/api/error-log`, { headers: { 'x-demo-role': 'office' } })
      assert.equal(techErrors.status, 403)
      const errors = await fetch(`http://127.0.0.1:${port}/api/error-log`, { headers: { 'x-demo-role': 'owner' } })
      assert.equal(errors.status, 200)
      const rows = await errors.json() as { message: string; source: string; at: string }[]
      assert.equal(rows.some((row) => row.message === 'Uncaught sample' && row.source === 'client' && row.at), true)
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
