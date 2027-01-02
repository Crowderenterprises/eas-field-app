import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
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
  const text = await res.text()
  const body = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) as Record<string, unknown> : { raw: text }
  return { status: res.status, body, text }
}

const marcus = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }

describe('technician data stays on that technician', { concurrency: false }, () => {
  test('Marcus cannot read or change Alicia or Devin, and the office still sees every route', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-tech-scope-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const boot = await j(`${base}/api/bootstrap`, { headers: marcus })
      assert.equal(boot.status, 200)
      const jobs = boot.body.jobs as { id: string; techId: string; date: string }[]
      assert.ok(jobs.length > 0)
      assert.equal(jobs.every((job) => job.techId === 'tech_marcus'), true)
      assert.equal(jobs.some((job) => job.id === 'job_andre' || job.id === 'job_helen' || job.id === 'job_camila'), false)
      const today = String(boot.body.today)
      const routeStops = jobs.filter((job) => job.date === today)
      assert.ok(routeStops.length > 0)
      assert.equal(routeStops.every((job) => job.techId === 'tech_marcus'), true)
      assert.deepEqual((boot.body.techs as { id: string; name: string }[]).map((tech) => tech.name), ['Marcus Hale'])
      const scopedText = JSON.stringify({ ...boot.body, demoIdentities: undefined })
      assert.equal(scopedText.includes('Alicia'), false)
      assert.equal(scopedText.includes('Devin'), false)
      assert.equal(boot.text.includes('Andre'), false)
      assert.deepEqual((boot.body.demoIdentities as { id: string }[]).map((row) => row.id).sort(), ['tech_alicia', 'tech_devin', 'tech_marcus'])
      assert.equal(/mister[\s_-]*brush/i.test(boot.text), false)
      const customers = new Set((boot.body.customers as { id: string }[]).map((customer) => customer.id))
      assert.equal(customers.has('cust_andre'), false)
      assert.equal((boot.body.payments as { jobId: string }[]).every((payment) => jobs.some((job) => job.id === payment.jobId)), true)
      assert.equal((boot.body.estimates as { techId: string | null }[]).every((estimate) => estimate.techId === 'tech_marcus'), true)
      assert.equal((boot.body.photos as { jobId: string }[]).every((photo) => jobs.some((job) => job.id === photo.jobId)), true)
      assert.deepEqual((boot.body.techPay as { techId: string }[]).map((entry) => entry.techId), ['tech_marcus'])

      const otherJob = await j(`${base}/api/jobs/job_andre/on-my-way`, { method: 'POST', headers: marcus, body: '{}' })
      assert.equal(otherJob.status, 403)
      const otherDoc = await j(`${base}/api/jobs/job_helen/document?kind=estimate`, { headers: marcus })
      assert.equal(otherDoc.status, 403)
      const otherPhoto = await j(`${base}/api/jobs/job_andre/photos`, {
        method: 'POST',
        headers: marcus,
        body: JSON.stringify({ kind: 'before', label: 'Before', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }),
      })
      assert.equal(otherPhoto.status, 403)
      const otherPay = await j(`${base}/api/jobs/job_helen/payments/zelle`, { method: 'POST', headers: marcus, body: JSON.stringify({ amount: 10 }) })
      assert.equal(otherPay.status, 403)
      const officeBoot = await j(`${base}/api/bootstrap`, { headers: office })
      const aliciaEstimate = (officeBoot.body.estimates as { id: string; techId: string | null }[]).find((estimate) => estimate.techId === 'tech_alicia')
      assert.ok(aliciaEstimate)
      const otherEstimate = await j(`${base}/api/estimates/${aliciaEstimate!.id}/sign`, {
        method: 'POST',
        headers: marcus,
        body: JSON.stringify({ signatureName: 'Andre', signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }),
      })
      assert.equal(otherEstimate.status, 403)

      assert.equal(officeBoot.status, 200)
      const officeJobs = officeBoot.body.jobs as { id: string; techId: string | null }[]
      assert.equal(officeJobs.some((job) => job.id === 'job_andre' && job.techId === 'tech_alicia'), true)
      assert.equal(officeJobs.some((job) => job.id === 'job_helen' && job.techId === 'tech_devin'), true)
      assert.equal(officeJobs.some((job) => job.id === 'job_jordan' && job.techId === 'tech_marcus'), true)
      const officeTechs = (officeBoot.body.techs as { name: string }[]).map((tech) => tech.name)
      assert.equal(officeTechs.includes('Marcus Hale'), true)
      assert.equal(officeTechs.includes('Alicia Nguyen'), true)
      assert.equal(officeTechs.includes('Devin Brooks'), true)
    } finally {
      await close()
    }
  })
})
