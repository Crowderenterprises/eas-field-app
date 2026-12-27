import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { TAP_TEST_OPTIONS } from '../shared/tapTest.ts'
import { createApp } from './app.ts'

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

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const body = await res.json() as Record<string, unknown>
  return { status: res.status, body }
}

describe('tap test page', { concurrency: false }, () => {
  test('lists candidate Terminal links and records the option that was tapped', async () => {
    assert.equal(TAP_TEST_OPTIONS.at(-1)?.href, 'https://apps.apple.com/us/app/stripe-terminal/id6785687390')
    assert.equal(TAP_TEST_OPTIONS.some((option) => option.href === 'stripe://'), true)
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-test-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const listed = await j(`${base}/api/tap-test`)
      assert.equal(listed.status, 200)
      assert.equal((listed.body.options as { id: string }[]).length, TAP_TEST_OPTIONS.length)
      const saved = await j(`${base}/api/tap-test`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ optionId: 'option-1', actor: 'Mr. Crowder' }),
      })
      assert.equal(saved.status, 200)
      assert.equal((saved.body.record as { label: string; href: string; actor: string }).label, 'Option 1')
      assert.equal((saved.body.record as { actor: string }).actor, 'Mr. Crowder')
      assert.equal((saved.body.record as { href: string }).href, 'stripe://')
      const again = await j(`${base}/api/tap-test`)
      assert.equal((again.body.records as { optionId: string }[]).at(-1)?.optionId, 'option-1')
      const bad = await j(`${base}/api/tap-test`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ optionId: 'charge-now' }),
      })
      assert.equal(bad.status, 400)
    } finally {
      await close()
    }
  })

  test('refuses the tap test when sign-in is required and nobody is signed in', async () => {
    const previous = {
      AUTH_MODE: process.env.AUTH_MODE,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      SAMPLE_DATA: process.env.SAMPLE_DATA,
      SESSION_SECRET: process.env.SESSION_SECRET,
      OWNER_GOOGLE_EMAILS: process.env.OWNER_GOOGLE_EMAILS,
    }
    process.env.AUTH_MODE = 'google'
    process.env.GOOGLE_CLIENT_ID = 'google-client-not-real'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret-not-real'
    process.env.SESSION_SECRET = 'session-secret-test'
    process.env.OWNER_GOOGLE_EMAILS = 'owner.sample@example.com'
    process.env.SAMPLE_DATA = 'off'
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tap-auth-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    try {
      const denied = await j(`http://127.0.0.1:${port}/api/tap-test`)
      assert.equal(denied.status, 401)
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
      await close()
    }
  })
})
