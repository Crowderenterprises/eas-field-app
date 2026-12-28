import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import { pdfPlainText } from './estimatePdf.ts'
import { dispatcherGoogleEmail, googleAllowedEmails } from './googleAuth.ts'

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
const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const MONEY_KEYS = ['price', 'amount', 'tip', 'commission', 'commissionRate', 'balance', 'total', 'surcharge', 'revenue', 'earned', 'paidOut', 'signedTotal', 'standardPrice', 'misterBrushSplit']

function moneyHits(value: unknown, pathName = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => moneyHits(entry, `${pathName}[${index}]`))
  if (!value || typeof value !== 'object') return []
  const hits: string[] = []
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEYS.includes(key)) hits.push(`${pathName}.${key}`)
    hits.push(...moneyHits(entry, `${pathName}.${key}`))
  }
  return hits
}

describe('office search, signatures, and dispatcher', { concurrency: false }, () => {
  test('unsigned Zelle stays locked, signatures land on the paid invoice, and search can assign', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-office-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const unsigned = await j(`${base}/api/payments/pay_blake/resolve`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(unsigned.status, 400)
      assert.match(String(unsigned.body.error), /sign the estimate first/)

      const search = await j(`${base}/api/office/customers?q=Helen`, { headers: office })
      assert.equal(search.status, 200)
      const results = search.body.results as { name: string; jobs: { id: string; techName: string }[] }[]
      assert.equal(results[0]?.name, 'Helen Cho')
      assert.equal(results[0]?.jobs.some((job) => job.id === 'job_helen' && job.techName === 'Devin Brooks'), true)

      const byCode = await j(`${base}/api/office/customers?q=${encodeURIComponent('EAS-')}`, { headers: office })
      assert.equal(byCode.status, 200)
      assert.ok(((byCode.body.results as unknown[]) ?? []).length > 0)

      const techSearch = await j(`${base}/api/office/customers?q=Helen`, { headers: marcus })
      assert.equal(techSearch.status, 403)

      const assigned = await j(`${base}/api/jobs/job_malik`, {
        method: 'PATCH',
        headers: office,
        body: JSON.stringify({ techId: 'tech_alicia' }),
      })
      assert.equal(assigned.status, 200)
      assert.equal(assigned.body.techId, 'tech_alicia')

      await j(`${base}/api/jobs/job_helen/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
        body: JSON.stringify({ signatureName: 'Helen Cho', signatureDataUrl: signPng }),
      })
      const boot = await j(`${base}/api/bootstrap`, { headers: office })
      const helen = (boot.body.jobs as { id: string; paySignName: string; paySignDataUrl: string; lines: { price: number }[] }[]).find((job) => job.id === 'job_helen')
      assert.equal(helen?.paySignName, 'Helen Cho')
      assert.equal(helen?.paySignDataUrl.startsWith('data:image/'), true)
      const price = (helen?.lines ?? []).reduce((sum, line) => sum + line.price, 0)
      const paid = await j(`${base}/api/jobs/job_helen/payments/tap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_devin' },
        body: JSON.stringify({ outcome: 'succeeded', amount: price, tip: 0 }),
      })
      assert.equal(paid.status, 200)
      const after = await j(`${base}/api/bootstrap`, { headers: office })
      const invoice = (after.body.invoices as { id: string; jobId: string; signatureName: string; signatureDataUrl: string }[]).find((row) => row.jobId === 'job_helen')
      assert.ok(invoice)
      assert.equal(invoice?.signatureName, 'Helen Cho')
      const view = await j(`${base}/api/invoices/${invoice!.id}`, { headers: office })
      assert.equal(view.status, 200)
      assert.equal(view.body.signatureName, 'Helen Cho')
      const doc = await j(`${base}/api/jobs/job_helen/document?kind=invoice`, { headers: office })
      assert.equal(doc.status, 200)
      const text = pdfPlainText(Buffer.from(String(doc.body.pdfBase64), 'base64'))
      assert.match(text, /Approved and signed by Helen Cho/)
      assert.match(text, /Customer signature/)
      assert.match(text, /Customer name \(printed\)/)
      assert.match(text, /Date and time signed/)
      assert.match(String(doc.body.fileName), /Invoice_Helen_Cho_.*_PAID\.pdf/)
    } finally {
      await close()
    }
  })

  test('dispatcher Naomi can assign, reschedule, and reorder, and never sees money', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-dispatch-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      assert.equal(boot.status, 200)
      assert.deepEqual(moneyHits(boot.body), [])
      assert.equal(boot.text.includes('commission'), false)
      const jobs = boot.body.jobs as { id: string; techId: string | null; payLabel?: string; date: string }[]
      assert.ok(jobs.some((job) => job.id === 'job_helen'))
      assert.ok(jobs.some((job) => job.id === 'job_jordan'))
      assert.equal(jobs.find((job) => job.id === 'job_helen')?.payLabel === 'Paid' || jobs.find((job) => job.id === 'job_helen')?.payLabel === 'Awaiting payment', true)
      assert.equal((boot.body.payments as unknown[]).length, 0)
      assert.equal((boot.body.invoices as unknown[]).length, 0)

      const search = await j(`${base}/api/office/customers?q=Helen`, { headers: dispatcher })
      assert.equal(search.status, 200)
      assert.deepEqual(moneyHits(search.body), [])

      const moved = await j(`${base}/api/jobs/job_helen`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ techId: 'tech_alicia' }),
      })
      assert.equal(moved.status, 200)
      assert.equal(moved.body.techId, 'tech_alicia')
      assert.deepEqual(moneyHits(moved.body), [])

      const today = String(boot.body.today)
      const shifted = await j(`${base}/api/jobs/job_helen`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ date: today, start: '13:00', end: '15:00' }),
      })
      assert.equal(shifted.status, 200)
      assert.equal(shifted.body.start, '13:00')

      const marcusJobs = jobs.filter((job) => job.techId === 'tech_marcus' && job.date === today).map((job) => job.id)
      assert.ok(marcusJobs.length >= 2)
      const reversed = [...marcusJobs].reverse()
      const reorder = await j(`${base}/api/dispatch/reorder`, {
        method: 'POST',
        headers: dispatcher,
        body: JSON.stringify({ techId: 'tech_marcus', date: today, jobIds: reversed }),
      })
      assert.equal(reorder.status, 200)

      const after = await j(`${base}/api/bootstrap`, { headers: dispatcher })
      const activity = (after.body.activity as { text: string }[]).map((entry) => entry.text).join('\n')
      assert.match(activity, /Naomi moved Helen Cho to Alicia/)

      for (const pathName of ['/api/payouts', '/api/unmatched', '/api/pay-admin', '/api/audit', '/api/invoices/inv_missing']) {
        const denied = await j(`${base}${pathName}`, { headers: dispatcher, method: pathName === '/api/payouts' ? 'POST' : 'GET', body: pathName === '/api/payouts' ? '{}' : undefined })
        assert.equal(denied.status, 403, pathName)
      }
      const zelle = await j(`${base}/api/payments/pay_blake/resolve`, {
        method: 'POST',
        headers: dispatcher,
        body: JSON.stringify({ action: 'confirm' }),
      })
      assert.equal(zelle.status, 403)
      const settings = await j(`${base}/api/settings`, { method: 'PATCH', headers: dispatcher, body: JSON.stringify({ collectOnSite: true }) })
      assert.equal(settings.status, 403)
      const priceEdit = await j(`${base}/api/jobs/job_helen`, {
        method: 'PATCH',
        headers: dispatcher,
        body: JSON.stringify({ lines: [{ name: 'Nope', price: 1 }] }),
      })
      assert.equal(priceEdit.status, 200)
      assert.equal(priceEdit.body.lines ? (priceEdit.body.lines as { name: string }[]).some((line) => line.name === 'Nope') : false, false)

      const marcusBoot = await j(`${base}/api/bootstrap`, { headers: marcus })
      const marcusJobsOnly = marcusBoot.body.jobs as { techId: string }[]
      assert.equal(marcusJobsOnly.every((job) => job.techId === 'tech_marcus'), true)
      assert.equal(marcusBoot.text.includes('Helen Cho'), false)
    } finally {
      await close()
    }
  })

  test('Naomi is the demo dispatcher and her Google email stays configurable', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
    const ui = readFileSync(path.join(root, 'src/ui.tsx'), 'utf8')
    const welcome = readFileSync(path.join(root, 'src/extras.tsx'), 'utf8')
    const officeUi = readFileSync(path.join(root, 'src/office.tsx'), 'utf8')
    assert.match(ui, /Naomi \(Dispatcher\)/)
    assert.match(ui, /Office \(Owner\)/)
    assert.match(welcome, /Naomi \(Dispatcher\)/)
    assert.match(officeUi, /Estimate not signed yet/)
    assert.match(officeUi, /Confirm Zelle received/)
    assert.equal(dispatcherGoogleEmail({}), '')
    assert.equal(googleAllowedEmails({ DISPATCHER_GOOGLE_EMAIL: '' }).includes(''), false)
    assert.deepEqual(googleAllowedEmails({ GOOGLE_ALLOWED_EMAILS: 'owner.sample@example.com', DISPATCHER_GOOGLE_EMAIL: '' }), ['owner.sample@example.com'])
  })
})
