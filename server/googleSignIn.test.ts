import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { authPlan, runAs } from './access.ts'
import { createApp } from './app.ts'
import { NOT_SET_UP } from './allowedUsers.ts'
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

describe('google sign-in allow list', () => {
  test('sample data keeps the demo switch until AUTH_MODE=google, and a removed user loses the next request', async () => {
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
      GOOGLE_ALLOWED_EMAILS: process.env.GOOGLE_ALLOWED_EMAILS,
      ALLOWED_USERS: process.env.ALLOWED_USERS,
      HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN,
      HIGHLEVEL_LOCATION_ID: process.env.HIGHLEVEL_LOCATION_ID,
    }
    delete process.env.AUTH_MODE
    delete process.env.SAMPLE_DATA
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    assert.equal(authPlan().mode, 'demo')
    process.env.AUTH_MODE = 'google'
    process.env.SESSION_SECRET = 'session-secret-test'
    process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
    process.env.ALLOWED_USERS = JSON.stringify([
      { email: 'pat.sample@example.com', role: 'technician', name: 'Pat Lee', commissionRate: 0.3, active: true },
    ])
    assert.equal(authPlan().mode, 'google')
    assert.equal(authPlan().ready, true)

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    jwk.kid = 'google-test'
    const now = Math.floor(Date.now() / 1000)
    const tokenFor = (email: string, name: string) => signToken(privateKey, {
      iss: 'https://accounts.google.com',
      aud: 'google-client-test',
      exp: now + 600,
      email,
      email_verified: true,
      name,
      sub: `google-${email}`,
    })
    const fetchFor = (email: string, name: string): typeof fetch => async (input) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ id_token: tokenFor(email, name) }), { status: 200 })
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      return new Response('no', { status: 500 })
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-google-users-'))
    const { port, store, close } = await listen(path.join(dir, 'store.json'))
    try {
      const owner = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('owner.sample@example.com', 'Mr. Crowder'))
      assert.equal(owner.viewer.role, 'owner')
      await assert.rejects(
        () => store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('stranger.sample@example.com', 'Stranger')),
        (error: unknown) => error instanceof Error && error.message === NOT_SET_UP,
      )
      const tech = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('pat.sample@example.com', 'Pat'))
      assert.equal(tech.viewer.role, 'technician')
      const boot = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { authorization: `Bearer ${tech.token}` } })
      assert.equal(boot.status, 200)

      await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, async () => {
        await assert.rejects(() => store.removeGoogleAllow('owner.sample@example.com'), /OWNER_GOOGLE_EMAILS/)
        const added = await store.saveGoogleAllow({
          email: 'new.tech@example.com',
          role: 'technician',
          name: 'New Tech',
        })
        assert.equal(added.role, 'technician')
        const listed = await store.listGoogleAllowlist()
        const created = listed.users.find((row) => row.email === 'new.tech@example.com')
        assert.equal(created?.commissionRate, 0.3)
        await store.removeGoogleAllow('pat.sample@example.com')
      })
      assert.equal(await store.viewerForToken(tech.token), null)
      const denied = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, { headers: { authorization: `Bearer ${tech.token}` } })
      assert.equal(denied.status, 401)
      const stillOwner = await store.viewerForToken(owner.token)
      assert.equal(stillOwner?.role, 'owner')

      process.env.SAMPLE_DATA = 'off'
      process.env.HIGHLEVEL_TOKEN = 'hl-token-test'
      process.env.HIGHLEVEL_LOCATION_ID = 'loc-test'
      const writes: string[] = []
      const previousFetch = globalThis.fetch
      globalThis.fetch = (async (input, init) => {
        const url = String(input)
        if (url.includes('/customValues') && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify({ customValues: [] }), { status: 200 })
        }
        if (url.includes('/customValues')) {
          writes.push(String(init?.body ?? ''))
          return new Response(JSON.stringify({ customValue: { id: 'cv1' } }), { status: 201 })
        }
        return new Response('no', { status: 500 })
      }) as typeof fetch
      try {
        const live = new Store(path.join(dir, 'live.json'))
        await live.ensureAllowedUsers()
        await runAs({ role: 'owner', techId: null, name: 'Mr. Crowder', userId: 'user_owner' }, () => live.saveGoogleAllow({
          email: 'dispatch.sample@example.com',
          role: 'dispatcher',
          name: 'Naomi',
        }))
        assert.equal(writes.some((body) => body.includes('dispatch.sample@example.com') && body.includes('EAS allowed users')), true)
      } finally {
        globalThis.fetch = previousFetch
      }
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })
})
