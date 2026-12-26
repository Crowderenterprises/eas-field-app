import { INVOICE_NOTE_DRAFT, disclosureVisible, invoicePaidLines, receiptLines } from '../shared/billing.ts'
import { jobMoney } from '../shared/selectors.ts'
import type { Job, JobStatus, Payment, StoreData } from '../shared/types.ts'
import { BLOCKED_CALENDAR_ID } from './highlevelImport.ts'
import { fileContactDocument, type WriteLog } from './highlevelFiles.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { buildPdf, documentName, jpegFromDataUrl } from './pilotPdf.ts'
import { sampleDataOn } from './sampleData.ts'

const API = 'https://services.leadconnectorhq.com'

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', Version: '2021-07-28' }
}

function contactIdFor(data: StoreData, job: Job) {
  return data.crmLinks?.find((link) => link.kind === 'contact' && link.localId === job.customerId)?.remoteId ?? ''
}

function appointmentIdFor(data: StoreData, job: Job) {
  return data.crmLinks?.find((link) => link.kind === 'appointment' && link.localId === job.id)?.remoteId ?? ''
}

export function snapshotNote(data: StoreData, job: Job) {
  const money = jobMoney(data, job)
  const paid = data.payments.filter((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const pending = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'pending')
  const lines = job.lines.map((line) => `${line.name} x${line.quantity} $${line.price.toFixed(2)}`).join('; ')
  const pay = paid[0]
  return [
    `EAS job ${job.id}`,
    `status: ${job.status}`,
    `lines: ${lines}`,
    `total: ${money.price.toFixed(2)}`,
    `tip: ${money.tipAmount.toFixed(2)}`,
    pay ? `payment: ${pay.method} ${pay.status} ${pay.reference}` : pending ? `payment: ${pending.method} pending ${pending.reference}` : 'payment: unpaid',
    pay && pay.surcharge - (pay.surchargeRefunded ?? 0) > 0 ? `Credit card surcharge: $${(pay.surcharge - (pay.surchargeRefunded ?? 0)).toFixed(2)}` : '',
    job.paySignedAt && job.paySignName ? `signed: yes ${job.paySignName}` : 'signed: no',
    ...(data.changeOrders ?? []).filter((order) => order.jobId === job.id).map((order) => `change order CO${order.number}: ${order.status} new total ${order.newTotal.toFixed(2)}`),
    'No customer text or email was sent.',
  ].filter(Boolean).join('\n')
}

export function tagsForJob(data: StoreData, job: Job) {
  const tags = [`job-${job.status.replaceAll('_', '-')}`]
  const paid = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const pendingZelle = data.payments.find((payment) => payment.jobId === job.id && payment.method === 'zelle' && payment.status === 'pending')
  if (paid?.method === 'zelle') tags.push('paid-zelle')
  else if (paid?.method === 'tap_to_pay') tags.push('paid-tap')
  else if (paid) tags.push('paid-card')
  if (pendingZelle) tags.push('zelle-pending')
  if (job.source === 'mister_brush') tags.push('mister brush')
  if (job.paySignedAt && job.paySignName) tags.push('estimate-signed')
  return tags
}

function appointmentStatus(status: JobStatus) {
  if (status === 'completed') return 'showed'
  return 'confirmed'
}

async function customFieldWrites(data: StoreData, job: Job, contactId: string, token: string, location: string, fetchImpl: typeof fetch, log: WriteLog[]) {
  const response = await fetchImpl(`${API}/locations/${encodeURIComponent(location)}/customFields?model=contact`, { headers: headers(token) })
  if (!response.ok) return
  const body = await response.json().catch(() => ({})) as { customFields?: { id?: string; name?: string; fieldKey?: string }[] }
  const fields = body.customFields ?? []
  const money = jobMoney(data, job)
  const paid = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
  const wanted: Record<string, string> = {
    eas_job_status: job.status,
    eas_line_items: job.lines.map((line) => `${line.name} x${line.quantity}`).join('; '),
    eas_total: money.price.toFixed(2),
    eas_tip: money.tipAmount.toFixed(2),
    eas_payment_method: paid?.method ?? '',
    eas_payment_status: paid ? 'paid' : 'unpaid',
    eas_stripe_payment_intent: paid?.reference?.startsWith('pi_') ? paid.reference : '',
  }
  const customFields = []
  for (const [key, value] of Object.entries(wanted)) {
    const field = fields.find((entry) => entry.fieldKey === key || entry.fieldKey === `contact.${key}` || entry.name?.toLowerCase() === key)
    if (field?.id && value) customFields.push({ id: field.id, fieldValue: value })
  }
  if (!customFields.length) {
    log.push({ step: 'custom-fields', ok: true, detail: 'No matching EAS custom fields on this location.' })
    return
  }
  const saved = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}`, {
    method: 'PUT',
    headers: headers(token),
    body: JSON.stringify({ customFields }),
  })
  log.push({ step: 'custom-fields', ok: saved.ok, detail: `${customFields.length} fields ${saved.status}` })
}

export async function writeJobToHighLevel(data: StoreData, job: Job, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, log: WriteLog[] = []) {
  if (!highlevelSendOn(env)) return log
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const contactId = contactIdFor(data, job)
  const appointmentId = appointmentIdFor(data, job)
  if (!token || !contactId) return log
  if (appointmentId) {
    const updated = await fetchImpl(`${API}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, {
      method: 'PUT',
      headers: headers(token),
      body: JSON.stringify({
        appointmentStatus: appointmentStatus(job.status),
        description: snapshotNote(data, job),
        toNotify: false,
      }),
    })
    log.push({ step: 'appointment', ok: updated.ok, detail: `${appointmentId} ${updated.status}` })
  }
  const tagged = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/tags`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ tags: tagsForJob(data, job) }),
  })
  log.push({ step: 'tags', ok: tagged.ok, detail: tagsForJob(data, job).join(',') })
  const note = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ title: `EAS job ${job.id}`, body: snapshotNote(data, job) }),
  })
  log.push({ step: 'job-note', ok: note.ok, detail: job.id })
  await customFieldWrites(data, job, contactId, token, env.HIGHLEVEL_LOCATION_ID?.trim() ?? '', fetchImpl, log)
  return log
}

function alreadyFiled(data: StoreData, localId: string) {
  return data.crmLinks?.some((link) => link.kind === 'media' && link.localId === localId)
}

async function fileOne(data: StoreData, job: Job, localId: string, fileName: string, bytes: Buffer, contentType: string, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, log: WriteLog[]) {
  if (alreadyFiled(data, localId)) return
  const customer = data.customers.find((entry) => entry.id === job.customerId)
  const contactId = contactIdFor(data, job)
  if (!customer || !contactId) return
  const filed = await fileContactDocument({ contactId, clientName: customer.name, fileName, bytes, contentType }, env, fetchImpl, log)
  if (!filed) return
  data.crmLinks.push({ kind: 'media', localId, remoteId: filed.mediaId || filed.fileName, updatedAt: new Date().toISOString() })
}

export async function fileJobDocuments(data: StoreData, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, log: WriteLog[] = []) {
  if (!highlevelSendOn(env) || sampleDataOn(env)) return log
  for (const estimate of data.estimates) {
    const job = data.jobs.find((entry) => entry.id === estimate.jobId) ?? data.jobs.find((entry) => entry.customerId === estimate.customerId)
    if (!job) continue
    const customer = data.customers.find((entry) => entry.id === estimate.customerId)
    if (!customer) continue
    const number = estimate.id.replace(/^est_/, '').slice(-8) || '1'
    const lines = [`Estimate ${number}`, customer.name, ...estimate.lines.map((line) => `${line.name} $${line.price.toFixed(2)}`), estimate.note].filter(Boolean)
    await fileOne(data, job, `estimate:${estimate.id}`, documentName('Estimate', customer.name, number), buildPdf(lines), 'application/pdf', env, fetchImpl, log)
    if (estimate.status === 'signed') {
      await fileOne(data, job, `estimate-signed:${estimate.id}`, documentName('Estimate', customer.name, number, '_SIGNED'), buildPdf([...lines, `Signed by ${estimate.signatureName}`]), 'application/pdf', env, fetchImpl, log)
    }
  }
  for (const job of data.jobs) {
    const customer = data.customers.find((entry) => entry.id === job.customerId)
    if (!customer || !contactIdFor(data, job)) continue
    const photos = data.photos.filter((photo) => photo.jobId === job.id)
    const photoPages = photos.flatMap((photo) => {
      const jpeg = jpegFromDataUrl(photo.dataUrl)
      return jpeg ? [{ label: `${photo.label} ${photo.kind.toUpperCase()}`, jpeg }] : []
    })
    const money = jobMoney(data, job)
    const invoiceNo = `INV-${job.id.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase()}`
    const orders = (data.changeOrders ?? []).filter((order) => order.jobId === job.id)
    const paidRows = data.payments.filter((payment) => payment.jobId === job.id && payment.status === 'succeeded')
    const lines = [
      money.state === 'paid' ? `Invoice ${invoiceNo} PAID` : `Invoice ${invoiceNo}`,
      customer.name,
      'Original items',
      ...(job.originalLines?.length ? job.originalLines : job.lines).map((line) => `${line.name} $${line.price.toFixed(2)}`),
      ...orders.flatMap((order) => [
        `Change order CO${order.number} ${order.status}`,
        ...order.added.map((row) => `Added ${row.name} $${row.price.toFixed(2)}`),
        ...order.removed.map((row) => `Removed ${row.name} $${row.price.toFixed(2)}`),
        ...order.changed.map((row) => `Changed ${row.name} ${row.detail}`),
        `New total $${order.newTotal.toFixed(2)}`,
      ]),
      ...paidRows.map((payment) => `Payment received $${payment.amount.toFixed(2)} ${payment.method}`),
      ...(money.state !== 'paid' && disclosureVisible() ? [INVOICE_NOTE_DRAFT] : []),
      ...(() => {
        const paidRow = paidRows[0]
        const surcharge = paidRow ? Math.max(0, paidRow.surcharge - (paidRow.surchargeRefunded ?? 0)) : 0
        if (money.state === 'paid' && surcharge > 0 && disclosureVisible() && paidRow) {
          return invoicePaidLines(paidRow.amount, surcharge, paidRow.amount + surcharge + paidRow.tip)
        }
        return [`Total $${money.price.toFixed(2)}`]
      })(),
      money.state === 'paid' ? 'PAID' : 'UNPAID',
    ]
    if (job.status === 'completed' || money.state === 'paid') {
      await fileOne(data, job, `invoice:${job.id}`, documentName('Invoice', customer.name, invoiceNo), buildPdf(lines, photoPages), 'application/pdf', env, fetchImpl, log)
    }
    if (money.state === 'paid') {
      await fileOne(data, job, `invoice-paid:${job.id}`, documentName('Invoice', customer.name, invoiceNo, '_PAID'), buildPdf([...lines, 'PAID'], photoPages), 'application/pdf', env, fetchImpl, log)
      const paid = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
      const receiptSurcharge = paid ? Math.max(0, paid.surcharge - (paid.surchargeRefunded ?? 0)) : 0
      const receiptLinesForPdf = paid && receiptSurcharge > 0 && disclosureVisible()
        ? [`Receipt ${invoiceNo}`, customer.name, ...receiptLines(paid.amount, receiptSurcharge, paid.amount + receiptSurcharge + paid.tip), paid.reference ?? '']
        : [`Receipt ${invoiceNo}`, customer.name, `Paid $${(paid?.amount ?? money.price).toFixed(2)}`, paid?.reference ?? '']
      await fileOne(data, job, `receipt:${job.id}`, documentName('Receipt', customer.name, invoiceNo), buildPdf(receiptLinesForPdf), 'application/pdf', env, fetchImpl, log)
    }
    const estimate = data.estimates.find((entry) => entry.jobId === job.id) ?? data.estimates.find((entry) => entry.customerId === job.customerId)
    const estimateNo = estimate?.id.replace(/^est_/, '').slice(-8) || job.id.replace(/[^A-Za-z0-9]/g, '').slice(-8) || '1'
    for (const order of orders) {
      const coLines = [
        `Change order CO${order.number}`,
        customer.name,
        ...order.added.map((row) => `Added ${row.name} $${row.price.toFixed(2)}`),
        ...order.removed.map((row) => `Removed ${row.name} $${row.price.toFixed(2)}`),
        ...order.changed.map((row) => `Changed ${row.name} ${row.detail}`),
        `Previous total $${order.previousTotal.toFixed(2)}`,
        `New total $${order.newTotal.toFixed(2)}`,
        order.status === 'signed' ? `Signed by ${order.signatureName}` : 'Waiting for signature',
      ]
      await fileOne(data, job, `change-order:${order.id}:${order.status}`, documentName('Estimate', customer.name, estimateNo, `_CO${order.number}`), buildPdf(coLines), 'application/pdf', env, fetchImpl, log)
    }
    for (const photo of photos) {
      const bytes = jpegFromDataUrl(photo.dataUrl) ?? Buffer.from(photo.dataUrl.split(',')[1] ?? '', 'base64')
      const ext = photo.dataUrl.startsWith('data:image/png') ? 'png' : 'jpg'
      const type = ext === 'png' ? 'image/png' : 'image/jpeg'
      await fileOne(data, job, photo.id, `Photo_${customer.name.replace(/\s+/g, '_')}_${photo.kind}_${photo.id}.${ext}`, bytes, type, env, fetchImpl, log)
    }
  }
  return log
}

export async function syncPilotCrm(data: StoreData, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  if (!highlevelSendOn(env) || sampleDataOn(env)) return []
  const log: WriteLog[] = []
  for (const job of data.jobs) {
    if (!appointmentIdFor(data, job) && !contactIdFor(data, job)) continue
    await writeJobToHighLevel(data, job, env, fetchImpl, log)
  }
  await fileJobDocuments(data, env, fetchImpl, log)
  data.syncPlan.push({
    id: `sync_${Date.now()}`,
    direction: 'out',
    kind: 'pilot',
    summary: `HighLevel pilot write finished. ${log.filter((row) => row.ok).length} steps. No customer message was sent.`,
    wouldSend: false,
    createdAt: new Date().toISOString(),
  })
  return log
}

export function applyCrmTagsAndNotes(data: StoreData, contactId: string, tags: string[], notes: string[]) {
  const link = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.remoteId === contactId)
  if (!link) return
  const jobs = data.jobs.filter((job) => job.customerId === link.localId)
  const lower = tags.map((tag) => tag.toLowerCase())
  for (const job of jobs) {
    if (lower.includes('job-completed')) job.status = 'completed'
    else if (lower.includes('job-started')) job.status = 'started'
    else if (lower.includes('job-on-my-way')) job.status = 'on_my_way'
    const note = [...notes].reverse().find((body) => body.includes(`EAS job ${job.id}`))
    if (note) {
      const status = /status:\s*(scheduled|on_my_way|started|completed)/.exec(note)?.[1] as JobStatus | undefined
      if (status) job.status = status
      const tip = Number(/tip:\s*([0-9.]+)/.exec(note)?.[1] ?? '')
      const payment = /payment:\s*(\S+)\s+(\S+)\s+(\S+)/.exec(note)
      if (payment && payment[2] === 'succeeded' && !data.payments.some((row) => row.reference === payment[3])) {
        const method = payment[1] === 'zelle' || payment[1] === 'tap_to_pay' || payment[1] === 'card' ? payment[1] : 'card'
        const row: Payment = {
          id: `pay_crm_${job.id}`.slice(0, 40),
          jobId: job.id,
          method,
          status: 'succeeded',
          amount: jobMoney(data, job).price,
          tip: Number.isFinite(tip) ? tip : 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: payment[3],
          brand: '',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: new Date().toISOString(),
          recordedByName: 'HighLevel',
          recordedByUserId: null,
        }
        data.payments.push(row)
      }
    }
    const signedNote = notes.some((body) => /estimate-signed|signed document|signed estimate|service agreement signed/i.test(body) && (body.includes(job.id) || body.includes('EAS job')))
    if ((lower.includes('estimate-signed') || signedNote) && !job.paySignedAt) {
      job.paySignedAt = new Date().toISOString()
      job.paySignName = job.paySignName || 'Signed in CRM'
      if (!job.paySignDataUrl) job.paySignDataUrl = 'data:image/png;base64,crm'
    }
    if ((lower.includes('paid-card') || lower.includes('paid-zelle') || lower.includes('paid-tap')) && !data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded')) {
      data.payments.push({
        id: `pay_tag_${job.id}`.slice(0, 40),
        jobId: job.id,
        method: lower.includes('paid-zelle') ? 'zelle' : lower.includes('paid-tap') ? 'tap_to_pay' : 'card',
        status: 'succeeded',
        amount: jobMoney(data, job).price,
        tip: 0,
        surcharge: 0,
        surchargePercent: 0,
        reference: lower.includes('paid-zelle') ? 'CRM-ZELLE' : 'CRM-PAID',
        brand: '',
        last4: '',
        createdAt: new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
        recordedByName: 'HighLevel',
        recordedByUserId: null,
      })
    }
  }
}

export async function loadCrmState(data: StoreData, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch) {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  if (!token) return
  const contacts = [...new Set((data.crmLinks ?? []).filter((link) => link.kind === 'contact').map((link) => link.remoteId))]
  for (const contactId of contacts) {
    if (contactId === BLOCKED_CALENDAR_ID) continue
    const contactRes = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}`, { headers: headers(token) })
    const notesRes = await fetchImpl(`${API}/contacts/${encodeURIComponent(contactId)}/notes`, { headers: headers(token) })
    const contactBody = contactRes.ok ? await contactRes.json().catch(() => ({})) as { contact?: { tags?: string[] }; tags?: string[] } : {}
    const notesBody = notesRes.ok ? await notesRes.json().catch(() => ({})) as { notes?: { body?: string }[] } : {}
    const tags = contactBody.contact?.tags ?? contactBody.tags ?? []
    const notes = (notesBody.notes ?? []).map((note) => String(note.body ?? ''))
    applyCrmTagsAndNotes(data, contactId, Array.isArray(tags) ? tags.map(String) : [], notes)
  }
}
