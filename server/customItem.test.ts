import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { createApp } from './app.ts'
import type { ChangeOrder, Estimate, Job } from '../shared/types.ts'

const signPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function withApp(run: (api: {
  call: (method: string, route: string, body?: unknown, role?: string) => Promise<{ status: number; body: Record<string, unknown> }>
}) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'eas-custom-'))
  const { app } = createApp(path.join(dir, 'store.json'))
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  try {
    await run({
      call: async (method, route, body, role = 'owner') => {
        const res = await fetch(base + route, {
          method,
          headers: { 'content-type': 'application/json', 'x-demo-role': role, ...(role === 'technician' ? { 'x-demo-tech': 'tech_marcus' } : {}) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
        return { status: res.status, body: await res.json() as Record<string, unknown> }
      },
    })
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  }
}

const custom = { catalogId: null, name: 'Custom vent repair', description: 'Repair two vents\nAttic access', quantity: 2, price: 45.5 }

describe('visible custom items', { concurrency: false }, () => {
  test('every service builder shows a custom item button right after its service dropdown', () => {
    const read = (file: string) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
    const page = read('changeOrder.tsx')
    const dropdownEnd = page.indexOf('</label>', page.indexOf('data-testid="price-book-select"'))
    assert.match(page.slice(dropdownEnd, dropdownEnd + 250), /data-testid="add-custom-item"[^>]*>\+ Custom item<\/button>/)
    assert.match(page, /<option value="custom">Custom item \(manual\)<\/option>/)
    assert.match(page, /focusCustomItem\(customNameRef\.current\)/)
    assert.match(page, /data-testid="cancel-custom-item"/)
    const office = read('office.tsx')
    assert.equal((office.match(/<CustomItemPicker\b/g) ?? []).length, 2)
    assert.match(office, /\/items\?custom=1/)
    assert.match(read('extras.tsx'), /<CustomItemPicker\b/)
    const picker = read('customItem.tsx')
    assert.match(picker, /\+ Custom item/)
    assert.match(picker, /type="button"/)
    assert.equal(picker.includes('<form'), false, 'custom item editor must not nest a form inside a job form')
  })

  test('owner creates and edits jobs with custom items; technician saves them before and after signing', async () => {
    await withApp(async ({ call }) => {
      const boot = await call('GET', '/api/bootstrap')
      const created = await call('POST', '/api/jobs', {
        customerId: 'cust_jordan', date: boot.body.today, start: '09:00', end: '11:00', techId: 'tech_marcus',
        lines: [{ ...custom, partsMaterials: false }],
      })
      assert.equal(created.status, 200, JSON.stringify(created.body))
      const job = created.body as unknown as Job
      const check = (line: { catalogId?: string | null; name: string; description?: string; quantity?: number; price: number }) => {
        assert.deepEqual({ catalogId: line.catalogId, name: line.name, description: line.description, quantity: line.quantity, price: line.price }, custom)
      }
      check(job.lines[0])

      const patched = await call('PATCH', '/api/jobs/' + job.id, {
        lines: [...job.lines, { ...custom, name: 'Second custom item', partsMaterials: false }],
      })
      assert.equal(patched.status, 200, JSON.stringify(patched.body))
      assert.equal((patched.body as unknown as Job).lines.length, 2)

      const tech = await call('POST', '/api/jobs/job_jordan/items', {
        lines: [...(boot.body.jobs as Job[]).find((entry) => entry.id === 'job_jordan')!.lines, custom],
      }, 'technician')
      assert.equal(tech.status, 200, JSON.stringify(tech.body))
      assert.equal(tech.body.mode, 'estimate')

      const signed = await call('POST', '/api/jobs/' + job.id + '/sign', { signatureName: 'Test Customer', signatureDataUrl: signPng })
      assert.equal(signed.status, 200, JSON.stringify(signed.body))
      const current = await call('GET', '/api/bootstrap')
      const before = (current.body.jobs as Job[]).find((entry) => entry.id === job.id)!
      const changed = await call('POST', '/api/jobs/' + job.id + '/items', {
        lines: [...before.lines, { ...custom, id: 'line_custom_after', name: 'Added after signing' }],
      }, 'technician')
      assert.equal(changed.status, 200, JSON.stringify(changed.body))
      assert.equal(changed.body.mode, 'change_order')
      const order = changed.body.changeOrder as ChangeOrder
      assert.equal(order.added[0]?.name, 'Added after signing')
      const after = await call('GET', '/api/bootstrap')
      assert.deepEqual((after.body.jobs as Job[]).find((entry) => entry.id === job.id)!.lines, before.lines)
    })
  })

  test('standalone estimates keep custom details and quantity, including conversion to a job', async () => {
    await withApp(async ({ call }) => {
      const saved = await call('POST', '/api/estimates', { customerId: 'cust_jordan', techId: 'tech_marcus', lines: [custom], note: '' }, 'technician')
      assert.equal(saved.status, 200, JSON.stringify(saved.body))
      const estimate = saved.body as unknown as Estimate
      assert.equal(estimate.lines[0].description, custom.description)
      assert.equal(estimate.lines[0].quantity, 2)

      const edited = await call('PATCH', '/api/estimates/' + estimate.id, {
        customerId: 'cust_jordan', techId: 'tech_marcus', lines: [{ ...estimate.lines[0], quantity: 3 }], note: '',
      })
      assert.equal(edited.status, 200, JSON.stringify(edited.body))
      assert.equal((edited.body as unknown as Estimate).lines[0].quantity, 3)

      const invalid = await call('POST', '/api/estimates', { customerId: 'cust_jordan', lines: [{ ...custom, quantity: -1 }] })
      assert.equal(invalid.status, 400)

      const signed = await call('POST', '/api/estimates/' + estimate.id + '/sign', { signatureName: 'Test Customer', signatureDataUrl: signPng })
      assert.equal(signed.status, 200, JSON.stringify(signed.body))
      const converted = await call('POST', '/api/estimates/' + estimate.id + '/convert', {})
      assert.equal(converted.status, 200, JSON.stringify(converted.body))
      const line = (converted.body as unknown as Job).lines[0]
      assert.equal(line.catalogId, null)
      assert.equal(line.name, custom.name)
      assert.equal(line.description, custom.description)
      assert.equal(line.quantity, 3)
      assert.equal(line.price, custom.price)
    })
  })

  test('dispatcher can add unpriced custom items without setting or seeing prices', async () => {
    await withApp(async ({ call }) => {
      const boot = await call('GET', '/api/bootstrap')
      const base = { customerId: 'cust_jordan', date: boot.body.today, start: '09:00', end: '11:00', techId: 'tech_marcus' }
      const created = await call('POST', '/api/jobs', {
        ...base,
        catalogIds: ['cat_duct'],
        source: 'mister_brush',
        customItems: [{ ...custom, price: 999 }],
      }, 'dispatcher')
      assert.equal(created.status, 200, JSON.stringify(created.body))
      assert.equal(created.body.source, 'direct')
      const shown = created.body as unknown as Job
      assert.equal(shown.lines.length, 2)
      assert.equal(shown.lines.every((line) => !line.price), true)

      const id = shown.id
      const owner = async () => ((await call('GET', '/api/bootstrap')).body.jobs as Job[]).find((job) => job.id === id)!
      let job = await owner()
      assert.ok(job.lines[0].price > 0)
      assert.equal(job.lines[1].price, 0)
      assert.equal(job.lines[1].catalogId, null)
      assert.equal(job.lines[1].description, custom.description)

      const moved = await call('PATCH', '/api/jobs/' + id, { officeNotes: 'Rescheduled note' }, 'dispatcher')
      assert.equal(moved.status, 200, JSON.stringify(moved.body))
      job = await owner()
      assert.deepEqual(job.unpricedCustomLineIds, [job.lines[1].id])

      const blockedSign = await call('POST', '/api/jobs/' + id + '/sign', { signatureName: 'Test Customer', signatureDataUrl: signPng })
      assert.equal(blockedSign.status, 400)
      const blockedSend = await call('POST', '/api/jobs/' + id + '/document/send', { kind: 'estimate' })
      assert.equal(blockedSend.status, 400)

      const denied = await call('POST', '/api/jobs/' + id + '/items', { lines: job.lines }, 'dispatcher')
      assert.equal(denied.status, 403)

      const priced = await call('POST', '/api/jobs/' + id + '/items', {
        lines: job.lines.map((line, index) => index === 1 ? { ...line, price: 80 } : line),
      }, 'technician')
      assert.equal(priced.status, 200, JSON.stringify(priced.body))
      const signed = await call('POST', '/api/jobs/' + id + '/sign', { signatureName: 'Test Customer', signatureDataUrl: signPng })
      assert.equal(signed.status, 200, JSON.stringify(signed.body))

      const onlyCustom = await call('POST', '/api/jobs', { ...base, catalogIds: [], customItems: [custom] }, 'dispatcher')
      assert.equal(onlyCustom.status, 200, JSON.stringify(onlyCustom.body))
      const empty = await call('POST', '/api/jobs', { ...base, catalogIds: [], customItems: [{ name: ' ' }] }, 'dispatcher')
      assert.equal(empty.status, 400)
      const legacy = await call('POST', '/api/jobs', { ...base, lines: [custom] }, 'dispatcher')
      assert.equal(legacy.status, 400)
    })
  })
})
