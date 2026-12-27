import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { hidePartnerFromTech } from '../shared/partnerPrivacy.ts'
import { createSeed } from './seed.ts'
import { createApp } from './app.ts'

const partner = /mister[\s_-]*brush|misterBrushSplit/i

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
  return { status: res.status, body, text: JSON.stringify(body) }
}

describe('technician views hide the partner arrangement', { concurrency: false }, () => {
  test('redaction drops the name, the tag, and the split', () => {
    const hidden = hidePartnerFromTech(createSeed('2026-12-16'))
    const text = JSON.stringify(hidden)
    assert.equal(partner.test(text), false)
    assert.equal(hidden.jobs.find((job) => job.id === 'job_camila')?.doNotMessage, true)
    assert.equal(hidden.jobs.find((job) => job.id === 'job_camila')?.source, 'direct')
    assert.equal('misterBrushSplit' in hidden.settings, false)
  })

  test('tech bootstrap and review send hide the arrangement, and office stays unchanged', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-partner-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    try {
      const techHeaders = { 'x-demo-role': 'technician', 'x-demo-tech': 'tech_alicia' }
      const tech = await j(`${base}/api/bootstrap`, { headers: techHeaders })
      assert.equal(tech.status, 200)
      assert.equal(partner.test(tech.text), false)
      const camila = (tech.body.jobs as { id: string; source: string; doNotMessage?: boolean; officeNotes: string }[]).find((job) => job.id === 'job_camila')
      assert.equal(camila?.source, 'direct')
      assert.equal(camila?.doNotMessage, true)
      assert.equal(partner.test(camila?.officeNotes ?? ''), false)
      assert.equal(camila?.officeNotes, 'Do not text the customer.')
      const linaPay = (tech.body.techPay as { techId: string; lines: { jobId: string; calculation: string }[] }[]).find((entry) => entry.techId === 'tech_alicia')
      const linaLine = linaPay?.lines.find((line) => line.jobId === 'job_lina')
      assert.ok(linaLine)
      assert.equal(linaLine?.calculation.includes('109.50'), false)
      assert.match(linaLine?.calculation ?? '', /^Commission /)
      assert.ok(Array.isArray(tech.body.techPay))
      assert.equal((tech.body.jobs as { techId: string }[]).every((job) => job.techId === 'tech_alicia'), true)
      assert.equal((tech.body.techs as { id: string }[]).some((entry) => entry.id === 'tech_marcus'), false)

      const office = await j(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'office' } })
      assert.equal(office.status, 200)
      assert.match(office.text, /Mister Brush/)
      assert.match(office.text, /mister_brush/)
      assert.equal((office.body.settings as { misterBrushSplit: number }).misterBrushSplit, 0.5)
      const officeCamila = (office.body.jobs as { id: string; source: string }[]).find((job) => job.id === 'job_camila')
      assert.equal(officeCamila?.source, 'mister_brush')

      const blocked = await j(`${base}/api/reviews`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_alicia' },
        body: JSON.stringify({ jobId: 'job_lina' }),
      })
      assert.equal(blocked.status, 403)
      assert.equal(partner.test(blocked.text), false)
      assert.equal(blocked.body.error, 'Review request was not sent.')

      const officeSkip = await j(`${base}/api/reviews`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-demo-role': 'office' },
        body: JSON.stringify({ jobId: 'job_lina' }),
      })
      assert.equal(officeSkip.status, 200)
      assert.equal(officeSkip.body.detail, 'Not sent (Mister Brush/DND)')

      const techAgain = await j(`${base}/api/bootstrap`, { headers: techHeaders })
      assert.equal(partner.test(techAgain.text), false)
      const officeAgain = await j(`${base}/api/bootstrap`, { headers: { 'x-demo-role': 'office' } })
      assert.match(officeAgain.text, /Not sent \(Mister Brush\/DND\)/)
    } finally {
      await close()
    }
  })

  test('tech review button is hidden and office still shows the skip', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const job = readFileSync(path.join(root, 'job.tsx'), 'utf8')
    const button = job.slice(job.indexOf('export function SendReviewButton'), job.indexOf('export function ReviewPage'))
    assert.match(button, /session\?\.role === 'technician'\) return null/)
    assert.match(button, /Not sent \(Mister Brush\/DND\)/)
    const office = readFileSync(path.join(root, 'office.tsx'), 'utf8')
    assert.match(office, /Mister Brush - do not text/)
    assert.match(office, /Mister Brush split/)
  })
})
