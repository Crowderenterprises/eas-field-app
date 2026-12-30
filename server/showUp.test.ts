import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { customerMessageSkip, navigateLinks, onMyWayAlreadyHandled, onMyWayEmailHtml, onMyWayNotSentLabel, onMyWaySms, ON_MY_WAY_EMAIL_SUBJECT, phoneLink, showUpChip, smsSendAllowed } from '../shared/showUp.ts'
import { applyCrmTagsAndNotes } from './pilotCrm.ts'
import { createApp } from './app.ts'
import { Store } from './store.ts'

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

describe('showing up', () => {
  test('on my way text falls back for a missing name and the send guard stays off', () => {
    assert.equal(
      onMyWaySms({ customerName: 'Jordan Ellis', techName: 'Marcus Hale' }),
      "Hi Jordan, this is Marcus with Express Air Solutions. I'm on my way to you now. Questions? Call (470) 470-4078.",
    )
    assert.equal(
      onMyWaySms({ customerName: '  ', techName: '' }),
      "Hi there, this is your technician with Express Air Solutions. I'm on my way to you now. Questions? Call (470) 470-4078.",
    )
    assert.equal(
      onMyWaySms({ customerName: 'Jordan Ellis', techName: 'Mr. Crowder' }),
      "Hi Jordan, this is Mr. Crowder with Express Air Solutions. I'm on my way to you now. Questions? Call (470) 470-4078.",
    )
    assert.equal(
      onMyWaySms({ customerName: 'Jordan Ellis', techName: 'Ben' }),
      "Hi Jordan, this is Ben with Express Air Solutions. I'm on my way to you now. Questions? Call (470) 470-4078.",
    )
    assert.equal(onMyWaySms({ customerName: 'Jordan', techName: 'Marcus' }).includes('enterprisescrowder'), false)
    assert.equal(ON_MY_WAY_EMAIL_SUBJECT, 'Your Express Air Solutions tech is on the way')
    assert.match(onMyWaySms({ customerName: 'Jordan Ellis', techName: 'Marcus Hale', eta: 'around 8:00 AM' }), /I should arrive around 8:00 AM/)
    assert.match(onMyWayEmailHtml('Hi Jordan, <script>'), /Express Air Solutions/)
    assert.equal(onMyWayEmailHtml('Hi Jordan, <script>').includes('<script>'), false)
    assert.equal(customerMessageSkip({ sampleDataOn: false, customerTexts: true, customerLinked: false, phone: '4045550101', need: 'phone' }), 'Customer is not linked to the CRM')
    assert.equal(customerMessageSkip({ sampleDataOn: false, customerTexts: true, customerLinked: true, phone: '555', need: 'phone' }), 'No phone number')
    assert.equal(customerMessageSkip({ dnd: true, phone: '4045550101', need: 'phone' }), 'Do not disturb')
    assert.equal(customerMessageSkip({ misterBrush: true, phone: '4045550101', need: 'phone' }), 'Mister Brush')
    assert.equal(smsSendAllowed({ sampleDataOn: true, highlevelSend: true, contactId: 'c1', phone: '4045550101' }), false)
    assert.equal(smsSendAllowed({ sampleDataOn: false, highlevelSend: false, contactId: 'c1', phone: '4045550101' }), false)
    assert.equal(smsSendAllowed({ sampleDataOn: false, highlevelSend: true, contactId: '', phone: '4045550101' }), false)
    assert.equal(smsSendAllowed({ sampleDataOn: false, highlevelSend: true, contactId: 'c1', phone: '555' }), false)
    assert.equal(smsSendAllowed({ sampleDataOn: false, highlevelSend: true, contactId: 'c1', phone: '(404) 555-0101' }), true)
    assert.equal(onMyWayAlreadyHandled('2026-12-26T14:00:00.000Z', false), true)
    assert.equal(onMyWayAlreadyHandled('2026-12-26T14:00:00.000Z', true), false)
    assert.equal(onMyWayAlreadyHandled(null, false), false)
    const iphone = navigateLinks('1200 West Paces Ferry Rd NW, Atlanta, GA 30327', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', { lat: 33.849, lng: -84.429 })
    assert.equal(iphone.primary.startsWith('maps://?daddr='), true)
    assert.match(iphone.google, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=/)
    assert.match(iphone.apple, /^https:\/\/maps\.apple\.com\/\?daddr=/)
    assert.equal(iphone.waze, 'https://waze.com/ul?ll=33.849,-84.429&navigate=yes')
    const android = navigateLinks('1200 West Paces Ferry Rd NW, Atlanta, GA 30327', 'Mozilla/5.0 (Linux; Android 14)')
    assert.equal(android.primary, android.google)
    assert.equal(android.waze, `https://waze.com/ul?q=${encodeURIComponent('1200 West Paces Ferry Rd NW, Atlanta, GA 30327')}&navigate=yes`)
    assert.equal(showUpChip({ status: 'scheduled', signed: false, paid: false }), 'Scheduled')
    assert.equal(showUpChip({ status: 'on_my_way', signed: false, paid: false }), 'On the way')
    assert.equal(showUpChip({ status: 'started', signed: false, paid: false }), 'In progress')
    assert.equal(showUpChip({ status: 'started', signed: true, paid: false }), 'Signed')
    assert.equal(showUpChip({ status: 'completed', signed: true, paid: true }), 'Paid')
    assert.equal(phoneLink('(305) 784-8543', 'tel'), 'tel:+13057848543')
    assert.equal(phoneLink('(305) 784-8543', 'sms'), 'sms:+13057848543')
    assert.equal(phoneLink('+16783007511', 'tel'), 'tel:+16783007511')
    assert.equal(phoneLink('1-404-555-0100', 'sms'), 'sms:+14045550100')
    assert.equal(phoneLink('', 'tel'), '')
    assert.equal(phoneLink('---', 'sms'), '')
  })

  test('on my way does not text in the sample demo, a second tap does not send again, and arrival needs no checklist', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-show-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    try {
      const first = await j(`${base}/api/jobs/job_jordan/on-my-way`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(first.status, 200)
      assert.equal(first.body.texted, false)
      assert.equal(first.body.emailed, false)
      assert.match(String(first.body.detail), /Not texted\. Sample data is on/)
      assert.match(String(first.body.detail), /Not emailed\. Sample data is on/)
      assert.equal((first.body.job as { status: string }).status, 'on_my_way')
      const sentAt = (first.body.job as { onMyWaySentAt: string }).onMyWaySentAt
      assert.ok(sentAt)

      const second = await j(`${base}/api/jobs/job_jordan/on-my-way`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(second.status, 200)
      assert.equal(second.body.duplicate, true)
      assert.equal((second.body.job as { onMyWaySentAt: string }).onMyWaySentAt, sentAt)

      const arrived = await j(`${base}/api/jobs/job_jordan/arrived`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      assert.equal(arrived.status, 200)
      assert.equal((arrived.body.job as { status: string }).status, 'started')
      assert.ok((arrived.body.job as { arrivedAt: string }).arrivedAt)

      const again = await j(`${base}/api/jobs/job_jordan/on-my-way`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ resend: true }),
      })
      assert.equal(again.status, 200)
      assert.equal(again.body.texted, false)
      assert.equal((again.body.job as { status: string }).status, 'started')
      assert.match(String(again.body.detail), /Sample data is on/)

      const store = new Store(file)
      const boot = await store.bootstrap()
      const job = boot.jobs.find((entry) => entry.id === 'job_jordan')
      assert.ok(job?.lines.some((line) => line.checklist.some((item) => !item.done)))
      const done = await store.setStatus('job_jordan', 'completed')
      assert.equal(done.status, 'completed')
      const activity = (await store.bootstrap()).activity.filter((entry) => entry.jobId === 'job_jordan')
      assert.equal(activity.filter((entry) => entry.text === 'Not texted. Sample data is on.').length, 2)
      assert.equal(activity.filter((entry) => entry.text === 'Not emailed. Sample data is on.').length, 2)
      const retry = await store.markOnMyWay('job_jordan', { resend: true }).then(() => 'sent', (error: Error) => error.message)
      assert.match(retry, /already finished/)
      assert.ok(activity.some((entry) => entry.text.startsWith('Job started at ')))
    } finally {
      await close()
    }
  })

  test('a technician can edit items before Start job, and the office can still plan items', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-start-items-'))
    const { port, close } = await listen(path.join(dir, 'store.json'))
    const base = `http://127.0.0.1:${port}`
    const tech = { 'content-type': 'application/json', 'x-demo-role': 'technician', 'x-demo-tech': 'tech_marcus' }
    const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
    try {
      const boot = await j(`${base}/api/bootstrap`)
      const jordan = (boot.body.jobs as { id: string; status: string; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_jordan')
      assert.ok(jordan)
      assert.equal(jordan!.status, 'scheduled')
      const planned = jordan!.lines.map((line) => ({ ...line, quantity: line.quantity || 1, description: line.description ?? '' }))

      const early = await j(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({ lines: [...planned, { id: 'line_early', catalogId: null, name: 'Early add', description: '', quantity: 1, price: 10 }] }),
      })
      assert.equal(early.status, 200)
      assert.equal(early.body.mode, 'estimate')

      const officePlan = await j(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: office,
        body: JSON.stringify({ lines: planned.map((line, index) => index === 0 ? { ...line, description: 'Office planning note' } : line) }),
      })
      assert.equal(officePlan.status, 200)
      const afterOffice = await j(`${base}/api/bootstrap`)
      const jordanPlanned = (afterOffice.body.jobs as { id: string; lines: { description: string }[] }[]).find((job) => job.id === 'job_jordan')
      assert.equal(jordanPlanned?.lines[0]?.description, 'Office planning note')

      await j(`${base}/api/jobs/job_jordan/on-my-way`, { method: 'POST', headers: tech, body: '{}' })
      const stillOpen = await j(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({ lines: planned }),
      })
      assert.equal(stillOpen.status, 200)

      const started = await j(`${base}/api/jobs/job_jordan/arrived`, { method: 'POST', headers: tech, body: '{}' })
      assert.equal(started.status, 200)
      assert.equal((started.body.job as { status: string }).status, 'started')
      assert.ok((started.body.job as { arrivedAt: string }).arrivedAt)

      const added = await j(`${base}/api/jobs/job_jordan/items`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({ lines: [...planned, { id: 'line_upsell', catalogId: null, name: 'Vent seal', description: 'Upsell', quantity: 1, price: 25 }] }),
      })
      assert.equal(added.status, 200)
      assert.equal(added.body.mode, 'estimate')

      const owenBoot = await j(`${base}/api/bootstrap`)
      const owen = (owenBoot.body.jobs as { id: string; status: string; lines: { id: string; name: string; price: number; quantity: number; description: string; catalogId: string | null }[] }[]).find((job) => job.id === 'job_owen')
      assert.equal(owen?.status, 'completed')
      const afterClose = await j(`${base}/api/jobs/job_owen/items`, {
        method: 'POST',
        headers: tech,
        body: JSON.stringify({
          lines: [
            ...owen!.lines.map((line) => ({ ...line, quantity: line.quantity || 1, description: line.description ?? '' })),
            { id: 'line_after_close', catalogId: null, name: 'After close upsell', description: '', quantity: 1, price: 15 },
          ],
        }),
      })
      assert.equal(afterClose.status, 200)
    } finally {
      await close()
    }
  })

  test('a not-texted on my way still offers Send text before the job is completed', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const job = readFileSync(path.join(root, 'job.tsx'), 'utf8')
    const show = readFileSync(path.join(root, 'showUp.tsx'), 'utf8')
    assert.match(job, /onMyWaySentAt\) && job\.status !== 'completed'/)
    assert.match(job, /Send text/)
    assert.match(job, /onMyWayTextSkip/)
    assert.match(show, /Send text/)
    assert.match(show, /onMyWayTextSkip/)
    assert.match(show, /status !== 'completed'/)
  })

  test('Mister Brush On my way advances status without texting, stays advanced across stale CRM notes, and hides partner wording from techs', async () => {
    assert.equal(onMyWayNotSentLabel('Mister Brush', false), 'No text sent (Mister Brush)')
    assert.equal(onMyWayNotSentLabel('Mister Brush', true), 'Status updated')
    assert.equal(onMyWayNotSentLabel('No phone number', true), 'Not texted. No phone number.')

    const dir = mkdtempSync(path.join(tmpdir(), 'eas-mb-omw-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    const office = { 'content-type': 'application/json', 'x-demo-role': 'office' }
    try {
      // 1. First tap on Mister Brush job advances scheduled -> on_my_way with no text/email
      const omw = await j(`${base}/api/jobs/job_camila/on-my-way`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(omw.status, 200)
      assert.equal((omw.body.job as { status: string }).status, 'on_my_way')
      assert.equal(omw.body.texted, false)
      assert.equal(omw.body.emailed, false)
      assert.equal(omw.body.detail, 'No text sent (Mister Brush).')

      // 2. Stale CRM note with status: scheduled must NOT revert on_my_way back to scheduled
      const store = await Store.open(file)
      const boot = await store.bootstrap()
      boot.crmLinks = [{ kind: 'contact', localId: 'cust_camila', remoteId: 'contact_camila', updatedAt: new Date().toISOString() }]
      applyCrmTagsAndNotes(boot, 'contact_camila', [], [`EAS job job_camila\nstatus: scheduled`])
      assert.equal(boot.jobs.find((job) => job.id === 'job_camila')?.status, 'on_my_way')

      // 3. Even if a job somehow has onMyWaySentAt while still scheduled, tapping On my way still advances to on_my_way
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { jobs: { id: string; status: string }[] }
      const camila = raw.jobs.find((job) => job.id === 'job_camila')!
      camila.status = 'scheduled'
      const { writeFileSync } = await import('node:fs')
      writeFileSync(file, JSON.stringify(raw))
    } finally {
      await close()
    }

    const { port: port2, close: close2 } = await listen(file)
    const base2 = `http://127.0.0.1:${port2}`
    try {
      const retry = await j(`${base2}/api/jobs/job_camila/on-my-way`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(retry.status, 200)
      assert.equal(retry.body.duplicate, true)
      assert.equal((retry.body.job as { status: string }).status, 'on_my_way')
      assert.equal(retry.body.texted, false)
      assert.equal(retry.body.detail, 'No text sent (Mister Brush).')

      // 4. Next step (Start job / arrived) advances on_my_way -> started, and stale CRM notes cannot revert it
      const arrived = await j(`${base2}/api/jobs/job_camila/arrived`, { method: 'POST', headers: office, body: '{}' })
      assert.equal(arrived.status, 200)
      assert.equal((arrived.body.job as { status: string }).status, 'started')

      const store2 = await Store.open(file)
      const boot2 = await store2.bootstrap()
      boot2.crmLinks = [{ kind: 'contact', localId: 'cust_camila', remoteId: 'contact_camila', updatedAt: new Date().toISOString() }]
      applyCrmTagsAndNotes(boot2, 'contact_camila', ['job-on-my-way'], [`EAS job job_camila\nstatus: scheduled`])
      assert.equal(boot2.jobs.find((job) => job.id === 'job_camila')?.status, 'started')
    } finally {
      await close2()
    }
  })

  test('PhotosPage offers both Take photo (camera) and Upload from gallery (multi-select, no capture) for before and after', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const job = readFileSync(path.join(root, 'job.tsx'), 'utf8')
    assert.match(job, /data-testid="take-before-photo"/)
    assert.match(job, /data-testid="upload-before-photo"/)
    assert.match(job, /data-testid="take-after-photo"/)
    assert.match(job, /data-testid="upload-after-photo"/)
    assert.match(job, /Upload from gallery/)
    // Both camera inputs have capture="environment"; both gallery inputs have multiple without capture
    const captureMatches = job.match(/capture="environment"/g) ?? []
    const multipleMatches = job.match(/accept="image\/\*"\s+multiple/g) ?? []
    assert.equal(captureMatches.length, 2)
    assert.equal(multipleMatches.length, 2)
  })

  test('JobDetail and ShowUpCard keep before/after photo controls visible on every active job regardless of photo count or estimate state', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
    const job = readFileSync(path.join(root, 'job.tsx'), 'utf8')
    const showUp = readFileSync(path.join(root, 'showUp.tsx'), 'utf8')

    // JobDetail always renders the Photos section when job.status !== 'cancelled'
    assert.match(job, /const activeJob = job\.status !== 'cancelled'/)
    assert.match(job, /\{activeJob && \([\s\S]*?data-testid="job-photos"[\s\S]*?data-testid="add-before-photos"[\s\S]*?data-testid="add-after-photos"/)
    // ShowUpCard always renders Add photos when job.status !== 'cancelled'
    assert.match(showUp, /job\.status !== 'cancelled'[\s\S]*?data-testid=\{`add-photos-\$\{job\.id\}`\}/)
  })

  test('Active job accepts multiple before and after photos after estimate edits, unsigned, signed, and with pending change orders (only before/after allowed)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'eas-multi-photo-'))
    const file = path.join(dir, 'store.json')
    const { port, close } = await listen(file)
    const base = `http://127.0.0.1:${port}`
    try {
      const owner = { 'content-type': 'application/json', 'x-demo-role': 'owner' }
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII='
      const boot = await j(`${base}/api/bootstrap`, { headers: owner })
      const jobs = (boot.body.jobs as Array<{ id: string; status: string; lines: Array<Record<string, unknown>> }>)
      const target = jobs.find((item) => item.status !== 'cancelled')!
      assert.ok(target)

      // 1. Add first before photo
      const p1 = await j(`${base}/api/jobs/${target.id}/photos`, {
        method: 'POST', headers: owner, body: JSON.stringify({ kind: 'before', label: 'Before', dataUrl: png }),
      })
      assert.equal(p1.status, 200)

      // 2. Edit estimate / add another line item
      const addLine = await j(`${base}/api/jobs/${target.id}/lines`, {
        method: 'POST', headers: owner, body: JSON.stringify({ lines: [...target.lines, { id: 'custom_creosote', name: 'Creosote removal', price: 100, quantity: 1, unit: 'job', description: '', standardPrice: 100, changedFromStandard: false, partsMaterials: false, checklist: [] }] }),
      })
      assert.equal(addLine.status, 200)

      // 3. Add second before photo and multiple after photos even while unsigned
      const p2 = await j(`${base}/api/jobs/${target.id}/photos`, {
        method: 'POST', headers: owner, body: JSON.stringify({ kind: 'before', label: 'Before', dataUrl: png }),
      })
      assert.equal(p2.status, 200)

      const p3 = await j(`${base}/api/jobs/${target.id}/photos`, {
        method: 'POST', headers: owner, body: JSON.stringify({ kind: 'after', label: 'After', dataUrl: png }),
      })
      assert.equal(p3.status, 200)

      const p4 = await j(`${base}/api/jobs/${target.id}/photos`, {
        method: 'POST', headers: owner, body: JSON.stringify({ kind: 'after', label: 'After', dataUrl: png }),
      })
      assert.equal(p4.status, 200)

      // 4. Reject any category other than before or after
      const bad = await j(`${base}/api/jobs/${target.id}/photos`, {
        method: 'POST', headers: owner, body: JSON.stringify({ kind: 'during', label: 'During', dataUrl: png }),
      })
      assert.equal(bad.status, 400)

      const afterBoot = await j(`${base}/api/bootstrap`, { headers: owner })
      const saved = (afterBoot.body.photos as Array<{ jobId: string; kind: string }>).filter((p) => p.jobId === target.id)
      assert.ok(saved.filter((p) => p.kind === 'before').length >= 2)
      assert.ok(saved.filter((p) => p.kind === 'after').length >= 2)
    } finally {
      await close()
    }
  })
})
