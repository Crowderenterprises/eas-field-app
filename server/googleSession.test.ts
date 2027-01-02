import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sessionUsable, signedOutPath, signInRequiredMessage } from '../shared/signIn.ts'
import { createApp } from './app.ts'
import { readGoogleSession, signGoogleSession } from './googleSession.ts'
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

function signToken(privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], claims: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
  return `${header}.${body}.${signature}`
}

describe('Google sign-in redirects and restart-safe sessions', () => {
  test('signed-out Google mode goes to the Google page, and a demo session is not treated as signed in', () => {
    assert.equal(signedOutPath('google'), '/google-sign-in')
    assert.equal(signedOutPath('demo'), '/welcome')
    assert.equal(sessionUsable({ token: undefined }, 'google'), false)
    assert.equal(sessionUsable({ token: 'eas1.abc.def' }, 'google'), true)
    assert.equal(sessionUsable({ token: undefined }, 'demo'), true)
    assert.equal(signInRequiredMessage('Sign in is required.'), true)
    const app = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
    const api = readFileSync(path.join(root, 'src/api.ts'), 'utf8')
    const welcome = readFileSync(path.join(root, 'src/extras.tsx'), 'utf8')
    const signIn = readFileSync(path.join(root, 'src/googleSignIn.tsx'), 'utf8')
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    assert.match(app, /signedOutPath\(authMode\)/)
    assert.equal(app.includes('Navigate to="/welcome"'), false)
    assert.match(welcome, /Navigate to="\/google-sign-in"/)
    assert.match(api, /localStorage.removeItem\('eas-demo-session-v1'\)/)
    assert.match(api, /signedOutPath\(await authMode\(\)\)/)
    assert.match(api, /rememberTapTestReturn/)
    assert.equal(api.includes("session?.token &&"), false)
    assert.match(ui, /Sign in with Google/)
    assert.match(signIn, /Checking Google sign-in/)
    assert.match(signIn, /loaded && !ready && mode !== 'google'/)
  })

  test('a signed Google session still works after the saved sessions are wiped, and a removed user is refused', async () => {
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

    const secret = process.env.SESSION_SECRET
    const fresh = signGoogleSession('owner.sample@example.com', 'owner', secret)
    assert.equal(readGoogleSession(fresh, secret)?.email, 'owner.sample@example.com')
    assert.equal(readGoogleSession(fresh, 'other-session-secret'), null)
    assert.equal(readGoogleSession(signGoogleSession('owner.sample@example.com', 'owner', secret, Date.now() - 13 * 60 * 60 * 1000), secret), null)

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

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-google-restart-'))
    const first = await listen(path.join(dir, 'store.json'))
    try {
      const owner = await first.store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('owner.sample@example.com', 'Mr. Crowder'))
      await first.store.finishGoogle('code', 'http://127.0.0.1/callback', fetchFor('pat.sample@example.com', 'Pat'))
      assert.match(owner.token, /^eas1\./)
      const boot = await fetch(`http://127.0.0.1:${first.port}/api/bootstrap`, { headers: { authorization: `Bearer ${owner.token}` } })
      assert.equal(boot.status, 200)
      const denied = await fetch(`http://127.0.0.1:${first.port}/api/bootstrap`)
      assert.equal(denied.status, 401)
      assert.equal((await denied.json() as { error: string }).error, 'Sign in is required.')

      const restarted = new Store(path.join(dir, 'wiped.json'))
      const ownerAgain = await restarted.viewerForToken(fresh)
      assert.equal(ownerAgain?.role, 'owner')
      const techAgain = await restarted.viewerForToken(signGoogleSession('pat.sample@example.com', 'technician', secret))
      assert.equal(techAgain?.role, 'technician')

      process.env.ALLOWED_USERS = JSON.stringify([])
      const afterRemoval = new Store(path.join(dir, 'removed.json'))
      assert.equal(await afterRemoval.viewerForToken(signGoogleSession('pat.sample@example.com', 'technician', secret)), null)
      assert.equal((await afterRemoval.viewerForToken(fresh))?.role, 'owner')
    } finally {
      await first.close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
