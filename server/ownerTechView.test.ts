import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { hasOfficeTechSwitch, signedInHome } from '../shared/signIn.ts'
import { createApp } from './app.ts'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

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

function signToken(privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'], claims: Record<string, unknown>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-test', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = createSign('RSA-SHA256').update(`${header}.${body}`).sign(privateKey).toString('base64url')
  return `${header}.${body}.${signature}`
}

function cookieValue(header: string[] | undefined, name: string) {
  const row = (header ?? []).find((entry) => entry.startsWith(`${name}=`))
  return row ? decodeURIComponent(row.slice(name.length + 1).split(';')[0] ?? '') : ''
}

describe('owner who is also a technician', () => {
  test('Google sign-in sends an owner with a tech id to the office, and the view switch follows the role', async () => {
    assert.equal(signedInHome('owner'), '/office')
    assert.equal(signedInHome('office'), '/office')
    assert.equal(signedInHome('technician'), '/today')
    assert.equal(signedInHome('dispatcher'), '/office/dispatch')
    assert.equal(hasOfficeTechSwitch({ role: 'owner', techId: 'tech_crowder' }), true)
    assert.equal(hasOfficeTechSwitch({ role: 'office', techId: 'tech_desk' }), true)
    assert.equal(hasOfficeTechSwitch({ role: 'owner', techId: '' }), false)
    assert.equal(hasOfficeTechSwitch({ role: 'technician', techId: 'tech_marcus' }), false)
    assert.equal(hasOfficeTechSwitch({ role: 'dispatcher', techId: '' }), false)

    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const app = readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
    const callback = readFileSync(path.join(root, 'server/app.ts'), 'utf8')
    assert.match(ui, /hasOfficeTechSwitch\(session\) && <Link className="btn secondary inline" to="\/office" data-testid="office-view">Office view<\/Link>/)
    assert.match(ui, /hasOfficeTechSwitch\(session\) && <Link className="btn secondary inline" to="\/today" data-testid="my-jobs">My jobs<\/Link>/)
    assert.match(app, /signedInHome\(session!\.role\)/)
    assert.equal(app.includes('techId'), false)
    assert.match(callback, /signedInHome\(result\.viewer\.role\)/)
    assert.equal(callback.includes("result.viewer.techId ? '/today'"), false)

    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
      DISPATCHER_GOOGLE_EMAIL: process.env.DISPATCHER_GOOGLE_EMAIL,
      ALLOWED_USERS: process.env.ALLOWED_USERS,
    }
    process.env.AUTH_MODE = 'google'
    process.env.SAMPLE_DATA = 'off'
    process.env.GOOGLE_CLIENT_ID = 'google-client-test'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-test'
    process.env.SESSION_SECRET = 'session-secret-test'
    process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
    process.env.DISPATCHER_GOOGLE_EMAIL = 'naomi.sample@example.com'
    process.env.ALLOWED_USERS = JSON.stringify([
      { email: 'desk.sample@example.com', role: 'office', name: 'Office Desk', active: true },
      { email: 'pat.sample@example.com', role: 'technician', name: 'Pat Lee', commissionRate: 0.3, active: true },
    ])

    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>
    jwk.kid = 'google-test'
    const now = Math.floor(Date.now() / 1000)
    const originalFetch = globalThis.fetch
    let googleEmail = 'owner.sample@example.com'
    let googleName = 'Mr. Crowder'
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      if (url === 'https://oauth2.googleapis.com/token') {
        const token = signToken(privateKey, {
          iss: 'https://accounts.google.com',
          aud: 'google-client-test',
          exp: now + 600,
          email: googleEmail,
          email_verified: true,
          name: googleName,
          sub: `google-${googleEmail}`,
        })
        return new Response(JSON.stringify({ id_token: token }), { status: 200 })
      }
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
      return originalFetch(input, init)
    }) as typeof fetch

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-owner-tech-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const people = [
        { email: 'owner.sample@example.com', name: 'Mr. Crowder', home: '/office', techId: 'tech_crowder' },
        { email: 'desk.sample@example.com', name: 'Office Desk', home: '/office', techId: '' },
        { email: 'pat.sample@example.com', name: 'Pat Lee', home: '/today', techId: '' },
        { email: 'naomi.sample@example.com', name: 'Naomi', home: '/office/dispatch', techId: '' },
      ]
      for (const person of people) {
        googleEmail = person.email
        googleName = person.name
        const start = await fetch(`${base}/api/auth/google/start`, { redirect: 'manual' })
        assert.equal(start.status, 302)
        const state = cookieValue(start.headers.getSetCookie?.(), 'eas_google_state')
        assert.ok(state)
        const callback = await fetch(`${base}/api/auth/google/callback?code=code&state=${encodeURIComponent(state)}`, {
          redirect: 'manual',
          headers: { cookie: `eas_google_state=${encodeURIComponent(state)}` },
        })
        assert.equal(callback.status, 302)
        let location = callback.headers.get('location') ?? ''
        if (person.email.startsWith('pat')) {
          assert.equal(location.startsWith('/google-name#'), true, location)
          const token = cookieValue(callback.headers.getSetCookie?.(), 'eas_session')
          const named = await fetch(`${base}/api/auth/name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: `eas_session=${encodeURIComponent(token)}` },
            body: JSON.stringify({ name: 'Pat Lee' }),
          })
          assert.equal(named.status, 200)
          const again = await fetch(`${base}/api/auth/google/start`, { redirect: 'manual' })
          const nextState = cookieValue(again.headers.getSetCookie?.(), 'eas_google_state')
          const returned = await fetch(`${base}/api/auth/google/callback?code=code&state=${encodeURIComponent(nextState)}`, {
            redirect: 'manual',
            headers: { cookie: `eas_google_state=${encodeURIComponent(nextState)}` },
          })
          location = returned.headers.get('location') ?? ''
        }
        assert.equal(location.startsWith(`${person.home}#`), true, `${person.email} went to ${location}`)
        if (person.techId) assert.match(location, new RegExp(`techId=${person.techId}`))
        if (person.email.startsWith('owner')) assert.match(location, /role=owner/)
        if (person.email.startsWith('pat')) assert.match(location, /role=technician/)
      }
    } finally {
      globalThis.fetch = originalFetch
      await close()
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
