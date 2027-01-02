import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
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

async function j(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) as Record<string, unknown> : { raw: text }
  return { status: res.status, body, text }
}

const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
const dispatcher = { 'content-type': 'application/json', 'x-demo-role': 'dispatcher' }
const marcus = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
const MONEY_KEYS = ['price', 'amount', 'tip', 'commission', 'commissionRate', 'balance', 'total', 'surcharge', 'revenue', 'earned', 'paidOut']

function moneyHits(value: unknown, pathName = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => moneyHits(entry, `${pathName}[${index}]`))
  if (!value || typeof value !== 'object') return []
  const hits: string[] = []
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEYS.includes(key) && !(pathName === '' && key === 'total')) hits.push(`${pathName}.${key}`)
    hits.push(...moneyHits(entry, `${pathName}.${key}`))
  }
  return hits
}

describe('customer list', () => {
  test('office and dispatcher get every customer with an empty query, and a technician is denied', async () => {
    const form = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    assert.match(form, /data-testid=\{testId\}/)
    assert.match(form, /data-testid=\{`\$\{testId\}-list`\}/)
    assert.match(form, /createPortal/)
    const officeForm = form.slice(form.indexOf('function OfficeJobForm'), form.indexOf('function TechPickField'))
    assert.ok(officeForm.indexOf('office-tech') < officeForm.indexOf('Add from catalog'))
    assert.ok(officeForm.indexOf('Date') < officeForm.indexOf('office-tech'))

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-customers-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`, { headers: office })
      const names = (boot.body.customers as { name: string }[]).map((customer) => customer.name)
      const sorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))

      const listed = await j(`${base}/api/office/customers`, { headers: office })
      assert.equal(listed.status, 200)
      const results = listed.body.results as { id: string; name: string; phone: string; address: string; jobs: { techName: string }[] }[]
      assert.equal(listed.body.count, names.length)
      assert.equal(results.length, names.length)
      assert.deepEqual(results.map((customer) => customer.name), sorted)
      assert.equal(results.every((customer) => customer.phone && customer.address), true)
      assert.equal(results.some((customer) => customer.name === 'Camila Ortiz' && customer.jobs.some((job) => job.techName)), true)

      const filtered = await j(`${base}/api/office/customers?q=Helen`, { headers: office })
      assert.equal((filtered.body.results as { name: string }[]).map((customer) => customer.name).includes('Helen Cho'), true)
      assert.equal((filtered.body.results as unknown[]).length < names.length, true)

      const page = await j(`${base}/api/office/customers?limit=5&offset=0`, { headers: office })
      assert.equal((page.body.results as unknown[]).length, 5)
      assert.equal(page.body.count, names.length)
      const next = await j(`${base}/api/office/customers?limit=5&offset=5`, { headers: office })
      const firstIds = new Set((page.body.results as { id: string }[]).map((customer) => customer.id))
      assert.equal((next.body.results as { id: string }[]).some((customer) => firstIds.has(customer.id)), false)

      const dispatchList = await j(`${base}/api/office/customers`, { headers: dispatcher })
      assert.equal(dispatchList.status, 200)
      assert.equal(dispatchList.body.count, names.length)
      assert.equal(dispatchList.body.total, undefined)
      assert.equal((dispatchList.body.results as unknown[]).length, names.length)
      assert.deepEqual(moneyHits(dispatchList.body), [])

      const techList = await j(`${base}/api/office/customers`, { headers: marcus })
      assert.equal(techList.status, 403)
      const techSearch = await j(`${base}/api/office/customers?q=Helen`, { headers: marcus })
      assert.equal(techSearch.status, 403)
    } finally {
      await close()
    }
  })
})
