import { disclosureVisible, receiptLines } from '../shared/billing.ts'
import { techShortName } from '../shared/names.ts'
import { jobPayCode } from '../shared/jobNumber.ts'
import { jobMoney } from '../shared/selectors.ts'
import type { Job, JobStatus, Payment, StoreData } from '../shared/types.ts'
import { BLOCKED_CALENDAR_ID, calendarAllowed, historyImportResetHolds } from './highlevelImport.ts'
import { highLevelUserIdForTech } from './officeConfig.ts'
import { fileContactDocument, type WriteLog } from './highlevelFiles.ts'
import { highlevelSendOn } from './highlevelSync.ts'
import { nyDateISO, timestampNY } from '../shared/format.ts'
import { buildJobDocument } from './highlevelSend.ts'
import { buildPdf, documentName, jpegFromDataUrl } from './pilotPdf.ts'
import { sampleDataOn } from './sampleData.ts'

const API = 'https://services.leadconnectorhq.com'

function appointmentStamp(date: string, time: string) {
  const [hour, minute] = time.split(':').map(Number)
  return timestampNY(date, hour || 0, minute || 0)
}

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
  const lines = job.lines.map((line) => {
    const head = `${line.name} x${line.quantity} $${line.price.toFixed(2)}`
    const detail = (line.description ?? '').trim()
    return detail ? `${head}\n${detail}` : head
  }).join('\n')
  const pay = paid[0]
  return [
    `EAS job ${job.id}`,
    `status: ${job.status}`,
    `lines: ${lines}`,
    `total: ${money.price.toFixed(2)}`,
    `tip: ${money.tipAmount.toFixed(2)}`,
    pay ? `payment: ${pay.method} ${pay.status} ${pay.reference}` : pending ? `payment: ${pending.method} pending ${pending.reference}` : 'payment: unpaid',
    pay?.method === 'cash' ? `cash: amount ${pay.amount.toFixed(2)} tip ${pay.tip.toFixed(2)} held by ${techShortName(data.techs.find((tech) => tech.id === job.techId)?.name, 'technician')}` : '',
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
  else if (paid?.method === 'cash') tags.push('paid-cash')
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

export async function syncAppointmentAssignment(data: StoreData, job: Job, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = globalThis.fetch) {
  if (!highlevelSendOn(env) || sampleDataOn(env)) return { synced: false as const, detail: 'Calendar stayed in the app. Nothing was written to HighLevel.' }
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const appointmentId = appointmentIdFor(data, job)
  if (!token || !appointmentId) return { synced: false as const, detail: 'No HighLevel appointment is linked to this job.' }
  const current = await fetchImpl(`${API}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, { headers: headers(token) })
  const body = await current.json().catch(() => ({})) as { calendarId?: string; appointment?: { calendarId?: string }; event?: { calendarId?: string } }
  const calendarId = String(body.calendarId || body.appointment?.calendarId || body.event?.calendarId || '')
  if (!current.ok) throw new Error('The HighLevel appointment could not be read.')
  if (!calendarAllowed(calendarId, env)) {
    throw new Error('That appointment is not on an allowed calendar.')
  }
  const assignedUserId = highLevelUserIdForTech(job.techId, env)
  const updated = await fetchImpl(`${API}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, {
    method: 'PUT',
    headers: headers(token),
    body: JSON.stringify({
      calendarId,
      assignedUserId: assignedUserId || undefined,
      startTime: appointmentStamp(job.date, job.start),
      endTime: appointmentStamp(job.date, job.end),
      toNotify: false,
    }),
  })
  if (!updated.ok) {
    const detail = await updated.text().catch(() => '')
    throw new Error(`HighLevel did not accept the technician assignment (${updated.status}${detail ? ': ' + detail.replace(/\s+/g, ' ').slice(0, 200) : ''}).`)
  }
  return { synced: true as const, detail: assignedUserId ? 'Appointment assignment updated in HighLevel.' : 'Appointment updated. This technician has no HighLevel user id.' }
}

export async function writeJobToHighLevel(data: StoreData, job: Job, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch, log: WriteLog[] = []) {
  if (!highlevelSendOn(env)) return log
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const contactId = contactIdFor(data, job)
  const appointmentId = appointmentIdFor(data, job)
  if (!token || !contactId) return log
  if (appointmentId) {
    const current = await fetchImpl(`${API}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, { headers: headers(token) })
    const remote = await current.json().catch(() => ({})) as { calendarId?: string; appointment?: { calendarId?: string }; event?: { calendarId?: string } }
    const calendarId = String(remote.calendarId || remote.appointment?.calendarId || remote.event?.calendarId || '')
    if (!current.ok || !calendarAllowed(calendarId, env)) {
      log.push({ step: 'appointment', ok: false, detail: `${appointmentId} skipped` })
    } else {
      const assignedUserId = highLevelUserIdForTech(job.techId, env)
      const updated = await fetchImpl(`${API}/calendars/events/appointments/${encodeURIComponent(appointmentId)}`, {
        method: 'PUT',
        headers: headers(token),
        body: JSON.stringify({
          calendarId,
          appointmentStatus: appointmentStatus(job.status),
          description: snapshotNote(data, job),
          assignedUserId: assignedUserId || undefined,
          toNotify: false,
        }),
      })
      log.push({ step: 'appointment', ok: updated.ok, detail: `${appointmentId} ${updated.status}` })
    }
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
    const built = await buildJobDocument(data, job, 'estimate', estimate)
    await fileOne(data, job, `estimate:${estimate.id}`, built.fileName.replace(/_SIGNED\.pdf$/, '.pdf'), built.pdf, 'application/pdf', env, fetchImpl, log)
    if (estimate.status === 'signed') {
      const signedDoc = await buildJobDocument(data, job, 'estimate', estimate)
      await fileOne(data, job, `estimate-signed:${estimate.id}`, signedDoc.fileName.endsWith('_SIGNED.pdf') ? signedDoc.fileName : signedDoc.fileName.replace(/\.pdf$/, '_SIGNED.pdf'), signedDoc.pdf, 'application/pdf', env, fetchImpl, log)
    }
  }
  for (const job of data.jobs) {
    const customer = data.customers.find((entry) => entry.id === job.customerId)
    if (!customer || !contactIdFor(data, job)) continue
    const photos = data.photos.filter((photo) => photo.jobId === job.id)
    const money = jobMoney(data, job)
    const invoiceNo = jobPayCode(job)
    const orders = (data.changeOrders ?? []).filter((order) => order.jobId === job.id)
    const needsInvoice = ((job.status === 'completed' || money.state === 'paid') && !alreadyFiled(data, 'invoice:' + job.id))
      || (money.state === 'paid' && !alreadyFiled(data, 'invoice-paid:' + job.id))
    const invoiceDoc = await buildJobDocument(data, job, 'invoice', undefined, undefined, { env, fetchImpl, localOnly: !needsInvoice })
    if (job.status === 'completed' || money.state === 'paid') {
      await fileOne(data, job, `invoice:${job.id}`, invoiceDoc.fileName.replace(/_PAID\.pdf$/, '.pdf'), invoiceDoc.pdf, 'application/pdf', env, fetchImpl, log)
    }
    if (money.state === 'paid') {
      await fileOne(data, job, `invoice-paid:${job.id}`, invoiceDoc.fileName, invoiceDoc.pdf, 'application/pdf', env, fetchImpl, log)
      const paid = data.payments.find((payment) => payment.jobId === job.id && payment.status === 'succeeded')
      const receiptSurcharge = paid ? Math.max(0, paid.surcharge - (paid.surchargeRefunded ?? 0)) : 0
      const receiptLinesForPdf = paid && receiptSurcharge > 0 && disclosureVisible()
        ? [`Receipt ${invoiceNo}`, customer.name, ...receiptLines(paid.amount, receiptSurcharge, paid.amount + receiptSurcharge + paid.tip), paid.reference ?? '']
        : [`Receipt ${invoiceNo}`, customer.name, `Paid $${(paid?.amount ?? money.price).toFixed(2)}`, paid?.reference ?? '']
      await fileOne(data, job, `receipt:${job.id}`, documentName('Receipt', customer.name, invoiceNo), buildPdf(receiptLinesForPdf), 'application/pdf', env, fetchImpl, log)
    }
    const estimate = data.estimates.find((entry) => entry.jobId === job.id) ?? data.estimates.find((entry) => entry.customerId === job.customerId)
    for (const order of orders) {
      const changeDoc = await buildJobDocument(data, job, 'change_order', estimate, order.id)
      await fileOne(data, job, `change-order:${order.id}:${order.status}`, changeDoc.fileName, changeDoc.pdf, 'application/pdf', env, fetchImpl, log)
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

const CRM_STATUS_RANK: Record<JobStatus, number> = {
  scheduled: 0,
  on_my_way: 1,
  started: 2,
  completed: 3,
  cancelled: 4,
}

/** In-app progress never moves backwards from an older CRM note or tag (e.g. an earlier scheduled note cannot undo On my way or Start job). */
function crmStatusWouldReopen(job: Job, next: JobStatus) {
  if (next === 'cancelled') return false
  if (job.status === 'cancelled') return true
  if (next === 'completed') return false
  if (job.status === 'completed' || Boolean(job.completedAt)) return true
  const currentRank = Math.max(
    CRM_STATUS_RANK[job.status] ?? 0,
    job.arrivedAt ? CRM_STATUS_RANK.started : 0,
    job.onMyWaySentAt ? CRM_STATUS_RANK.on_my_way : 0,
  )
  return (CRM_STATUS_RANK[next] ?? 0) < currentRank
}

function applyCrmStatus(job: Job, next: JobStatus, data?: StoreData) {
  if (next === 'completed' && data && historyImportResetHolds(data, job)) return
  if (crmStatusWouldReopen(job, next)) {
    if (job.completedAt && job.status !== 'cancelled' && job.status !== 'completed') job.status = 'completed'
    return
  }
  job.status = next
}

function mentionsCrmJob(body: string, identifier: string) {
  if (!identifier) return false
  const escaped = identifier.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
  return new RegExp('(?<![A-Za-z0-9_-])' + escaped + '(?![A-Za-z0-9_-])').test(body)
}

export function applyCrmTagsAndNotes(data: StoreData, contactId: string, tags: string[], notes: string[]) {
  const link = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.remoteId === contactId)
  if (!link) return
  const jobs = data.jobs.filter((job) => job.customerId === link.localId)
  const lower = tags.map((tag) => tag.toLowerCase())
  for (const job of jobs) {
    const note = [...notes].reverse().find((body) => body.includes(`EAS job ${job.id}`))
    if (job.status !== 'cancelled' && (jobs.length === 1 || Boolean(note))) {
      if (lower.includes('job-completed')) applyCrmStatus(job, 'completed', data)
      else if (lower.includes('job-started')) applyCrmStatus(job, 'started', data)
      else if (lower.includes('job-on-my-way')) applyCrmStatus(job, 'on_my_way', data)
    }
    if (note) {
      const status = /status:\s*(scheduled|on_my_way|started|completed)/.exec(note)?.[1] as JobStatus | undefined
      if (status) applyCrmStatus(job, status, data)
      const tip = Number(/tip:\s*([0-9.]+)/.exec(note)?.[1] ?? '')
      const payment = /payment:\s*(\S+)\s+(\S+)\s+(\S+)/.exec(note)
      if (payment && payment[2] === 'succeeded' && !data.payments.some((row) => row.reference === payment[3])) {
        const method = payment[1] === 'zelle' || payment[1] === 'tap_to_pay' || payment[1] === 'card' || payment[1] === 'cash' ? payment[1] : 'card'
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
    // Contact-wide CRM tags must not rewrite closed or paid jobs.
    const openJobs = jobs.filter((entry) => entry.status !== 'completed' && entry.status !== 'cancelled')
    const crmInferenceAllowed = job.status !== 'completed' && job.status !== 'cancelled' &&
      !data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded')
    const soleOpenJob = openJobs.length === 1 && openJobs[0].id === job.id
    const isMisterBrush = job.source === 'mister_brush'
    const namesThisJob = (body: string) => mentionsCrmJob(body, job.id) || mentionsCrmJob(body, jobPayCode(job))
    const signedNote = notes.some((body) => /estimate-signed|signed document|signed estimate|service agreement signed/i.test(body) &&
      (isMisterBrush ? namesThisJob(body) : (body.includes(job.id) || body.includes('EAS job'))))
    const signed = (lower.includes('estimate-signed') && soleOpenJob && !isMisterBrush) || signedNote
    if (crmInferenceAllowed && signed && !job.paySignedAt) {
      job.paySignedAt = new Date().toISOString()
      job.paySignName = job.paySignName || 'Signed in CRM'
      if (!job.paySignDataUrl) job.paySignDataUrl = 'data:image/png;base64,crm'
    }
    const paidTag = lower.includes('paid-card') || lower.includes('paid-zelle') || lower.includes('paid-tap') || lower.includes('paid-cash')
    const notePaid = notes.some((body) => /paid-(card|zelle|tap|cash)/i.test(body) &&
      (isMisterBrush ? namesThisJob(body) : (body.includes(job.id) || jobs.length === 1)))
    const paidFromTag = paidTag && soleOpenJob && !isMisterBrush
    if (crmInferenceAllowed && (paidFromTag || notePaid)) {
      if (!data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded')) {
        const blob = `${lower.join(' ')} ${notes.join(' ')}`.toLowerCase()
        data.payments.push({
          id: `pay_tag_${job.id}`.slice(0, 40),
          jobId: job.id,
          method: blob.includes('paid-cash') ? 'cash' : blob.includes('paid-zelle') ? 'zelle' : blob.includes('paid-tap') ? 'tap_to_pay' : 'card',
          status: 'succeeded',
          amount: jobMoney(data, job).price,
          tip: 0,
          surcharge: 0,
          surchargePercent: 0,
          reference: blob.includes('paid-zelle') ? 'CRM-ZELLE' : 'CRM-PAID',
          brand: '',
          last4: '',
          createdAt: new Date().toISOString(),
          confirmedAt: new Date().toISOString(),
          recordedByName: 'HighLevel',
          recordedByUserId: null,
        })
      }
      job.paymentUnknown = false
    }
  }
}

export function applyPaidInvoices(data: StoreData, invoices: { id: string; contactId: string; amount: number; issueDate: string }[]) {
  let matched = 0
  for (const invoice of invoices) {
    const link = data.crmLinks?.find((entry) => entry.kind === 'contact' && entry.remoteId === invoice.contactId)
    if (!link) continue
    const reference = `CRM-INV-${invoice.id}`.slice(0, 40)
    if (data.payments.some((payment) => payment.reference === reference)) continue
    const jobs = data.jobs.filter((job) => job.customerId === link.localId && job.status !== 'cancelled')
    const open = jobs.filter((job) => !data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded'))
    const byDate = open.filter((job) => job.date === invoice.issueDate)
    const byAmount = open.filter((job) => Math.abs(jobMoney(data, job).price - invoice.amount) < 0.02)
    const job = byDate.length === 1 ? byDate[0] : byAmount.length === 1 ? byAmount[0] : open.length === 1 ? open[0] : null
    if (!job) continue
    const price = jobMoney(data, job).price
    data.payments.push({
      id: `pay_inv_${job.id}`.slice(0, 40),
      jobId: job.id,
      method: 'card',
      status: 'succeeded',
      amount: price,
      tip: 0,
      surcharge: 0,
      surchargePercent: 0,
      reference,
      brand: '',
      last4: '',
      createdAt: new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
      recordedByName: 'HighLevel',
      recordedByUserId: null,
    })
    job.paymentUnknown = false
    matched += 1
  }
  return matched
}

/** Past jobs the importer already completed stay completed, even if an older note set them back to scheduled. */
export function restoreImportedCompletions(data: StoreData, today = nyDateISO()) {
  let restored = 0
  for (const job of data.jobs) {
    if (job.status === 'cancelled' || job.status === 'completed') continue
    if (!job.completedAt) continue
    if (job.date >= today) continue
    job.status = 'completed'
    restored += 1
  }
  return restored
}

export function markUnknownImportedPayments(data: StoreData) {
  let unknown = 0
  for (const job of data.jobs) {
    if (!job.paymentUnknown) continue
    if (data.payments.some((payment) => payment.jobId === job.id && payment.status === 'succeeded')) {
      job.paymentUnknown = false
      continue
    }
    unknown += 1
  }
  return unknown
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
