import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { StoreData, Tech } from '../shared/types.ts'
import { runAs } from './access.ts'
import { allowedUsersJson, applyAllowedUsers, parseAllowedUsers } from './allowedUsers.ts'
import { createApp } from './app.ts'

const owner = { role: 'owner' as const, techId: null, name: 'Owner', userId: 'owner' }
const dispatcher = { role: 'dispatcher' as const, techId: null, name: 'Naomi', userId: 'dispatcher' }
const source = (file: string) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

describe('owner users page', { concurrency: false }, () => {
  test('renders Add a new user above Users with access, only for the owner', async () => {
    const require = createRequire(import.meta.url)
    const esbuild = require('esbuild') as {
      build: (options: unknown) => Promise<{ outputFiles: { text: string }[] }>
    }
    const render = async (role: string) => {
      const result = await esbuild.build({
        stdin: { contents: "export { GoogleAllow } from './src/admin.tsx'", resolveDir: process.cwd(), loader: 'tsx' },
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'node',
        jsx: 'automatic',
        logLevel: 'silent',
        packages: 'external',
        plugins: [{
          name: 'mock-session',
          setup(build: { onResolve: (filter: object, cb: (args: { path: string }) => unknown) => void; onLoad: (filter: object, cb: (args: { path: string }) => unknown) => void }) {
            build.onResolve({ filter: /^\.\/(session|data)\.tsx$/ }, (args) => ({ path: args.path, namespace: 'mock' }))
            build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
              contents: args.path.includes('session')
                ? 'export const useSession = () => ({ session: { role: ' + JSON.stringify(role) + ' } })'
                : 'export const useData = () => ({ data: { techs: [{ id: "tech_crowder", name: "Owner", active: true, homeAddress: "123 Private Test Address" }], jobs: [] }, reload: async () => {} })',
              loader: 'js',
            }))
          },
        }],
      })
      const mod = { exports: {} as { GoogleAllow: ComponentType<{ techs: Tech[] }> } }
      new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, mod, mod.exports)
      return renderToStaticMarkup(createElement(mod.exports.GoogleAllow, { techs: [] }))
    }
    const html = await render('owner')
    const add = html.indexOf('data-testid="add-user-card"')
    const list = html.indexOf('data-testid="users-with-access"')
    assert.ok(add >= 0 && list > add)
    const addCard = html.slice(add, html.indexOf('</form>', add))
    for (const text of ['Add a new user', 'Technician name', 'Google email', 'Technician', 'Dispatcher', 'Office/Owner', 'Commission %', 'value="30"', 'Phone (optional)', 'Home address (optional)', 'Technician record', 'Add user', 'They sign in with this Google email.']) {
      assert.ok(addCard.includes(text), 'missing ' + text)
    }
    assert.match(html.slice(list), /Users with access/)
    assert.equal(html.includes('123 Private Test Address'), false)
    assert.equal(await render('dispatcher'), '')
    assert.equal(await render('technician'), '')

    const admin = source('src/admin.tsx')
    assert.ok(admin.indexOf('<GoogleAllow techs={data?.techs') < admin.indexOf('Each technician has their own pay method'))
    const settings = source('src/office.tsx')
    assert.ok(settings.indexOf('<GoogleAllow techs={data.techs}') > settings.indexOf('<h1>Settings</h1>'))
    assert.ok(settings.indexOf('<GoogleAllow techs={data.techs}') < settings.indexOf('<h1>Settings</h1>') + 200)
    assert.match(admin, /window\.confirm\(.*Remove.*They will be signed out/)
  })

  test('adds users with optional phone and default commission without changing existing users', async () => {
    const previous = { SAMPLE_DATA: process.env.SAMPLE_DATA, HIGHLEVEL_TOKEN: process.env.HIGHLEVEL_TOKEN }
    process.env.SAMPLE_DATA = 'on'
    delete process.env.HIGHLEVEL_TOKEN
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-users-page-'))
    const { app, store } = createApp(path.join(dir, 'store.json'))
    const server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    try {
      await store.bootstrap()
      const data = (store as unknown as { data: StoreData }).data
      await runAs(owner, async () => {
        await store.listGoogleAllowlist()
        const before = structuredClone(data.googleAllowlist)
        const techsBefore = structuredClone(data.techs)

        const a = await store.saveGoogleAllow({ email: 'first.new@example.com', role: 'technician', name: 'First New', phone: '(404) 555-0123' })
        const b = await store.saveGoogleAllow({ email: 'second.new@example.com', role: 'dispatcher', name: 'Second New' })
        const first = data.googleAllowlist.find((row) => row.email === a.email)!
        const second = data.googleAllowlist.find((row) => row.email === b.email)!
        assert.equal(first.commissionRate, 0.3)
        assert.equal(first.phone, '(404) 555-0123')
        assert.equal(data.techs.find((tech) => tech.id === a.techId)?.phone, '(404) 555-0123')
        assert.equal(second.phone, undefined)

        await assert.rejects(() => store.saveGoogleAllow({ email: 'bad@example.com', role: 'technician', name: 'Bad Phone', phone: 'abc' }), /valid phone/)
        await assert.rejects(() => store.saveGoogleAllow({ email: 'bad@example.com', role: 'technician', name: 'Bad Commission', commissionPercent: 101 }), /between 0% and 100%/)
        await assert.rejects(() => store.saveGoogleAllow({ email: 'bad@example.com', role: 'technician' }), /technician name/)
        await assert.rejects(() => store.saveGoogleAllow({ email: 'not-an-email', role: 'dispatcher' }), /Google account email/)

        for (const row of before) assert.deepEqual(data.googleAllowlist.find((entry) => entry.email === row.email), row)
        for (const tech of techsBefore) assert.deepEqual(data.techs.find((entry) => entry.id === tech.id), tech)

        const restored = parseAllowedUsers(allowedUsersJson(data.googleAllowlist))
        assert.equal(restored.find((row) => row.email === a.email)?.phone, '(404) 555-0123')
        const copy = structuredClone(data)
        copy.googleAllowlist = []
        copy.techs = copy.techs.filter((tech) => tech.id !== a.techId)
        applyAllowedUsers(copy, restored, 'tech_crowder')
        assert.equal(copy.googleAllowlist.find((row) => row.email === a.email)?.phone, '(404) 555-0123')
        assert.equal(copy.techs.find((tech) => tech.id === a.techId)?.phone, '(404) 555-0123')

        await store.changeGoogleAllowEmail(b.email, 'second.changed@example.com')
        await store.removeGoogleAllow('second.changed@example.com')
        assert.equal(data.googleAllowlist.find((row) => row.email === 'second.changed@example.com')?.active, false)
      })

      await runAs(dispatcher, async () => {
        await assert.rejects(() => store.listGoogleAllowlist(), /owner/i)
        await assert.rejects(() => store.saveGoogleAllow({ email: 'x@example.com', role: 'owner' }), /owner/i)
        await assert.rejects(() => store.removeGoogleAllow('first.new@example.com'), /owner/i)
      })
      for (const role of ['dispatcher', 'technician']) {
        const headers = { 'content-type': 'application/json', 'x-demo-role': role }
        assert.equal((await fetch(base + '/api/auth/google/allowlist', { headers })).status, 403)
        assert.equal((await fetch(base + '/api/auth/google/allowlist', { method: 'POST', headers, body: JSON.stringify({ email: 'x@example.com', role: 'owner' }) })).status, 403)
      }
      assert.equal((await fetch(base + '/api/auth/google/allowlist', { headers: { 'x-demo-role': 'owner' } })).status, 200)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
