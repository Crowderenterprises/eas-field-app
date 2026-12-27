import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { googleStartUrl } from './googleAuth.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function listen(file: string) {
  const { app, store } = createApp(file)
  const server = app.listen(0, '127.0.0.1')
  return new Promise<{ port: number; store: ReturnType<typeof createApp>['store']; close: () => Promise<void> }>((resolve) => {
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

describe('sign out', () => {
  test('Google sign-in asks for an account choice, and each role can sign out', async () => {
    assert.match(googleStartUrl({ clientId: 'id', redirectUri: 'http://127.0.0.1/callback', state: 'abc' }), /prompt=select_account/)
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const office = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    const extras = readFileSync(path.join(root, 'src/extras.tsx'), 'utf8')
    const signOut = readFileSync(path.join(root, 'src/signOut.ts'), 'utf8')
    assert.match(ui, /data-testid="sign-out"/)
    assert.match(ui, /AccountBar/)
    assert.match(office, /<SignOutCard \/>/)
    assert.match(office, /dispatcher && <SignOutCard \/>/)
    assert.match(extras, /<SignOutCard \/>/)
    assert.match(signOut, /localStorage.removeItem/)
    assert.match(signOut, /sessionStorage.removeItem/)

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
    process.env.ALLOWED_USERS = JSON.stringify([
      { email: 'pat.sample@example.com', role: 'technician', name: 'Pat Lee', commissionRate: 0.3, active: true },
    ])

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    jwk.kid = 'google-test'
    const now = Math.floor(Date.now() / 1000)
    const fetchFor = (email: string, name: string): typeof fetch => async (input) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
        const body = Buffer.from(JSON.stringify({
          iss: 'https://accounts.google.com',
          aud: 'google-client-test',
          exp: now + 600,
          email,
          email_verified: true,
          name,
          sub: `google-${email}`,
        })).toString('base64url')
        const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
        return new Response(JSON.stringify({ id_token: `${header}.${body}.${signature}` }), { status: 200 })
      }
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      return new Response('no', { status: 500 })
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-logout-'))
    const { port, store, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const start = await fetch(`${base}/api/auth/google/start`, { redirect: 'manual' })
      assert.equal(start.status, 302)
      assert.match(start.headers.get('location') ?? '', /prompt=select_account/)

      const roles = [
        { email: 'owner.sample@example.com', name: 'Mr. Crowder', role: 'owner' },
        { email: 'pat.sample@example.com', name: 'Pat Lee', role: 'technician' },
        { email: 'naomi.sample@example.com', name: 'Naomi', role: 'dispatcher' },
      ] as const

      for (const person of roles) {
        const signedIn = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor(person.email, person.name))
        assert.equal(signedIn.viewer.role, person.role)
        const before = await fetch(`${base}/api/bootstrap`, { headers: { cookie: `eas_session=${encodeURIComponent(signedIn.token)}` } })
        assert.equal(before.status, 200)

        const loggedOut = await fetch(`${base}/api/auth/logout`, {
          method: 'POST',
          headers: { cookie: `eas_session=${encodeURIComponent(signedIn.token)}` },
        })
        assert.equal(loggedOut.status, 200)
        const body = await loggedOut.json() as { ok: boolean; redirect: string }
        assert.equal(body.ok, true)
        assert.equal(body.redirect, '/google-sign-in?signedout=1')
        const cleared = loggedOut.headers.getSetCookie?.() ?? []
        assert.equal(cleared.some((entry) => entry.startsWith('eas_session=;') && entry.includes('Max-Age=0')), true)

        const afterCookie = await fetch(`${base}/api/bootstrap`, { headers: { cookie: `eas_session=${encodeURIComponent(signedIn.token)}` } })
        assert.equal(afterCookie.status, 401)
        const afterBearer = await fetch(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${signedIn.token}` } })
        assert.equal(afterBearer.status, 401)

        const again = await store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor(person.email, person.name))
        const getOut = await fetch(`${base}/api/auth/logout`, {
          redirect: 'manual',
          headers: { authorization: `Bearer ${again.token}` },
        })
        assert.equal(getOut.status, 302)
        assert.equal(getOut.headers.get('location'), '/google-sign-in?signedout=1')
        const getCleared = getOut.headers.getSetCookie?.() ?? []
        assert.equal(getCleared.some((entry) => entry.startsWith('eas_session=;') && entry.includes('Max-Age=0')), true)
        const afterGet = await fetch(`${base}/api/bootstrap`, { headers: { authorization: `Bearer ${again.token}` } })
        assert.equal(afterGet.status, 401)
      }

      delete process.env.AUTH_MODE
      const demoOut = await fetch(`${base}/api/auth/logout`, { method: 'POST' })
      assert.equal((await demoOut.json() as { redirect: string }).redirect, '/welcome?signedout=1')
    } finally {
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
