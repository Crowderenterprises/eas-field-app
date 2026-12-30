import { timingSafeEqual } from 'node:crypto'
import { timestampNY } from '../shared/format.ts'
import { isDnd, jobMoney, jobPrice } from '../shared/selectors.ts'
import type { CatalogItem, Customer, Job, Photo, StoreData } from '../shared/types.ts'
import { locationId } from './crm.ts'
import { calendarIdFor, loadHighLevelConfig, type HighLevelCalendarKey, type HighLevelConfig, type HighLevelStageKey } from './highlevelConfig.ts'

const API = 'https://services.leadconnectorhq.com'

export type SyncWrite = {
  kind: 'contact' | 'opportunity' | 'appointment' | 'note' | 'tags' | 'invoice' | 'product' | 'payment' | 'media'
  localId: string
  method: 'POST' | 'PUT'
  url: string
  body: Record<string, unknown>
}

export function highlevelSendOn(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.HIGHLEVEL_TOKEN?.trim()) && env.HIGHLEVEL_SEND === '1'
}

export function webhookSecretOk(provided: string, env: NodeJS.ProcessEnv = process.env) {
  const expected = env.HIGHLEVEL_WEBHOOK_SECRET?.trim() ?? ''
  if (!expected || !provided) return false
  const left = Buffer.from(provided)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function stageKeyForJob(data: StoreData, job: Job): HighLevelStageKey {
  const reviewed = (data.reviews ?? []).some((review) => review.jobId === job.id)
  if (reviewed && !isDnd(job)) return 'reviewAsked'
  if (jobMoney(data, job).state === 'paid') return 'paid'
  if (job.status === 'completed') return 'jobCompleted'
  if (isInspectionJob(data, job)) return 'inspection'
  return 'jobBooked'
}

export function calendarKeyForJob(data: StoreData, job: Job): HighLevelCalendarKey {
  if (isDnd(job)) return 'misterBrush'
  if (isInspectionJob(data, job)) return 'inspection'
  const items = job.lines.map((line) => data.catalog.find((entry) => entry.id === line.catalogId)).filter((item): item is CatalogItem => Boolean(item))
  if (items.some((item) => item.id === 'cat_dryer' || /dryer/i.test(item.category) || /dryer/i.test(item.name))) return 'dryerVent'
  if (items.some((item) => /chimney/i.test(item.category) || /chimney/i.test(item.name))) return 'chimney'
  if (items.some((item) => item.id === 'cat_duct' || /duct/i.test(item.name))) return 'airDuct'
  return 'default'
}

export function outboundPlan(data: StoreData, env: NodeJS.ProcessEnv = process.env, config: HighLevelConfig = loadHighLevelConfig()): SyncWrite[] {
  const location = locationId(env)
  const writes: SyncWrite[] = []
  for (const item of data.catalog) {
    writes.push({
      kind: 'product',
      localId: item.id,
      method: 'POST',
      url: `${API}/products/`,
      body: {
        locationId: location,
        name: item.name,
        productType: 'SERVICE',
        description: item.sample ? `Sample item. ${item.description}` : item.description,
        price: item.price,
        unit: item.unit,
      },
    })
  }

  const customersWithJobs = new Set(data.jobs.map((job) => job.customerId))
  for (const estimate of data.estimates) {
    if (estimate.jobId || customersWithJobs.has(estimate.customerId)) continue
    const customer = data.customers.find((entry) => entry.id === estimate.customerId)
    if (!customer) continue
    writes.push(contactWrite(customer, false, location))
    writes.push(opportunityWrite(data, config, location, {
      localId: estimate.id,
      name: customer.name,
      contactId: remoteOrLocal(data, 'contact', customer.id),
      stageKey: 'estimateQuoted',
      monetaryValue: estimate.jobId && data.jobs.some((job) => job.id === estimate.jobId) ? jobPrice(data.jobs.find((job) => job.id === estimate.jobId)!) : estimate.lines.reduce((sum, line) => sum + line.price * (line.quantity || 1), 0),
      won: false,
    }))
  }
  for (const customer of data.customers) {
    const hasJob = customersWithJobs.has(customer.id)
    const hasEstimate = data.estimates.some((estimate) => estimate.customerId === customer.id)
    if (hasJob || hasEstimate) continue
    writes.push(contactWrite(customer, false, location))
    writes.push(opportunityWrite(data, config, location, {
      localId: `lead_${customer.id}`,
      name: customer.name,
      contactId: remoteOrLocal(data, 'contact', customer.id),
      stageKey: 'newLead',
      monetaryValue: 0,
      won: false,
    }))
  }

  for (const job of data.jobs) {
    const customer = data.customers.find((entry) => entry.id === job.customerId)
    if (!customer) continue
    const dnd = isDnd(job)
    const photos = data.photos.filter((photo) => photo.jobId === job.id)
    const stageKey = stageKeyForJob(data, job)
    const stage = config.stages[stageKey]
    const calendarKey = calendarKeyForJob(data, job)
    const calendarId = calendarIdFor(config, calendarKey)
    writes.push(contactWrite(customer, dnd, location))
    writes.push({
      kind: 'tags',
      localId: customer.id,
      method: 'POST',
      url: `${API}/contacts/${remoteOrLocal(data, 'contact', customer.id)}/tags`,
      body: { tags: dnd ? ['mister brush', 'do-not-disturb'] : ['express-air'] },
    })
    writes.push(opportunityWrite(data, config, location, {
      localId: job.id,
      name: customer.name,
      contactId: remoteOrLocal(data, 'contact', customer.id),
      stageKey,
      monetaryValue: jobPrice(job),
      won: job.status === 'completed',
    }))
    writes.push({
      kind: 'appointment',
      localId: job.id,
      method: data.crmLinks?.some((link) => link.kind === 'appointment' && link.localId === job.id) ? 'PUT' : 'POST',
      url: appointmentUrl(data, job.id),
      body: {
        locationId: location,
        calendarId,
        calendarName: config.calendars[calendarKey].name,
        contactId: remoteOrLocal(data, 'contact', customer.id),
        title: customer.name,
        startTime: appointmentTime(job.date, job.start),
        endTime: appointmentTime(job.date, job.end),
        appointmentStatus: job.status === 'completed' ? 'showed' : 'confirmed',
      },
    })
    for (const photo of photos) writes.push(mediaWrite(photo, location))
    const fileNotes = photos.map((photo) => photoFile(photo, data).fileName)
    writes.push({
      kind: 'note',
      localId: job.id,
      method: 'POST',
      url: `${API}/contacts/${remoteOrLocal(data, 'contact', customer.id)}/notes`,
      body: {
        body: [
          dnd
            ? `Job ${job.id} is a Mister Brush job. Do not message this customer.`
            : `Job ${job.id} is ${job.status}. No customer text or email was sent.`,
          stageKey === 'reviewAsked' ? 'Review stage recorded. The review request message was not sent.' : '',
          fileNotes.length ? `Photo files: ${fileNotes.join(', ')}.` : '',
        ].filter(Boolean).join(' '),
        photoFiles: photos.map((photo) => photoFile(photo, data)),
        pipelineStageId: stage.id,
      },
    })
  }
  for (const invoice of data.invoices ?? []) {
    const job = data.jobs.find((entry) => entry.id === invoice.jobId)
    const dnd = Boolean(job && isDnd(job))
    const photos = data.photos.filter((photo) => photo.jobId === invoice.jobId)
    writes.push({
      kind: 'invoice',
      localId: invoice.id,
      method: 'POST',
      url: `${API}/invoices`,
      body: {
        locationId: location,
        name: invoice.number,
        currency: 'USD',
        items: invoice.lines.map((line) => ({ name: line.name, amount: line.price })),
        photoFiles: photos.map((photo) => photoFile(photo, data)),
        sendInvoice: false,
        dnd,
      },
    })
  }
  for (const payment of data.payments.filter((entry) => entry.status === 'succeeded')) {
    const invoice = (data.invoices ?? []).find((entry) => entry.paymentId === payment.id)
    if (!invoice) continue
    writes.push({
      kind: 'payment',
      localId: payment.id,
      method: 'POST',
      url: `${API}/invoices/${remoteOrLocal(data, 'invoice', invoice.id)}/record-payment`,
      body: {
        amount: payment.amount,
        mode: payment.method,
        notes: 'Recorded in the field app. No customer message was sent.',
      },
    })
  }
  return writes
}

function isInspectionJob(data: StoreData, job: Job) {
  return job.lines.some((line) => {
    const item = data.catalog.find((entry) => entry.id === line.catalogId)
    return line.catalogId === 'cat_inspect' || /inspection/i.test(line.name) || /inspection/i.test(item?.name ?? '')
  })
}

function opportunityWrite(
  data: StoreData,
  config: HighLevelConfig,
  location: string,
  input: { localId: string; name: string; contactId: string; stageKey: HighLevelStageKey; monetaryValue: number; won: boolean },
): SyncWrite {
  const stage = config.stages[input.stageKey]
  return {
    kind: 'opportunity',
    localId: input.localId,
    method: data.crmLinks?.some((link) => link.kind === 'opportunity' && link.localId === input.localId) ? 'PUT' : 'POST',
    url: opportunityUrl(data, input.localId),
    body: {
      locationId: location,
      pipelineId: config.pipeline.id,
      pipelineName: config.pipeline.name,
      pipelineStageId: stage.id,
      pipelineStage: stage.name,
      contactId: input.contactId,
      name: input.name,
      status: input.won ? 'won' : 'open',
      monetaryValue: input.monetaryValue,
    },
  }
}

function contactWrite(customer: Customer, dnd: boolean, location: string): SyncWrite {
  return {
    kind: 'contact',
    localId: customer.id,
    method: 'POST',
    url: `${API}/contacts/upsert`,
    body: {
      locationId: location,
      name: customer.name,
      phone: dnd ? undefined : customer.phone,
      email: dnd ? undefined : customer.email,
      dnd,
      tags: dnd ? ['mister brush', 'do-not-disturb'] : ['express-air'],
      source: 'Express Air field app',
    },
  }
}

function mediaWrite(photo: Photo, location: string): SyncWrite {
  const file = photoFile(photo)
  return {
    kind: 'media',
    localId: photo.id,
    method: 'POST',
    url: `${API}/medias/upload-file`,
    body: {
      locationId: location,
      hosted: false,
      name: file.fileName,
      contentType: file.contentType,
      byteLength: file.byteLength,
      photoId: photo.id,
      label: photo.label,
      kind: photo.kind,
      dataUrl: photo.dataUrl,
    },
  }
}

export function photoFile(photo: Photo, data?: StoreData) {
  const uploaded = data?.crmLinks?.find((link) => link.kind === 'media' && link.localId === photo.id)
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(photo.dataUrl)
  const contentType = match?.[1] ?? 'image/jpeg'
  const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg'
  const bytes = match ? Buffer.from(match[2], 'base64') : Buffer.alloc(0)
  return {
    photoId: photo.id,
    fileName: `${photo.jobId}-${photo.kind}-${photo.id}.${ext}`,
    contentType,
    byteLength: bytes.length,
    label: photo.label,
    kind: photo.kind,
    fileId: uploaded?.remoteId ?? null,
    wouldUpload: !uploaded,
  }
}

function appointmentTime(date: string, time: string) {
  const [hour, minute] = time.split(':').map(Number)
  return timestampNY(date, hour || 0, minute || 0)
}

function remoteOrLocal(data: StoreData, kind: SyncWrite['kind'] | 'invoice', localId: string) {
  return data.crmLinks?.find((link) => link.kind === kind && link.localId === localId)?.remoteId ?? localId
}

function opportunityUrl(data: StoreData, localId: string) {
  const remote = data.crmLinks?.find((link) => link.kind === 'opportunity' && link.localId === localId)?.remoteId
  return remote ? `${API}/opportunities/${remote}` : `${API}/opportunities`
}

function appointmentUrl(data: StoreData, jobId: string) {
  const remote = data.crmLinks?.find((link) => link.kind === 'appointment' && link.localId === jobId)?.remoteId
  return remote ? `${API}/calendars/events/appointments/${remote}` : `${API}/calendars/events/appointments`
}

export function previewWrite(write: SyncWrite) {
  const body = { ...write.body }
  delete body.dataUrl
  return { ...write, body }
}

export async function sendWrites(
  writes: SyncWrite[],
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
): Promise<{ kind: string; localId: string; remoteId: string }[]> {
  const token = env.HIGHLEVEL_TOKEN?.trim() ?? ''
  const saved: { kind: string; localId: string; remoteId: string }[] = []
  for (const write of writes) {
    if (write.url.includes('/conversations') || write.url.includes('/messages')) continue
    const response = write.kind === 'media'
      ? await fetchImpl(write.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          Version: '2021-07-28',
        },
        body: mediaForm(write.body),
      })
      : await fetchImpl(write.url, {
        method: write.method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Version: '2021-07-28',
        },
        body: JSON.stringify(write.body),
      })
    if (!response.ok) continue
    const body = await response.json().catch(() => ({})) as { id?: string; fileId?: string; url?: string; contact?: { id?: string }; opportunity?: { id?: string } }
    const remoteId = body.contact?.id ?? body.opportunity?.id ?? body.fileId ?? body.id ?? write.localId
    saved.push({ kind: write.kind, localId: write.localId, remoteId })
  }
  return saved
}

function mediaForm(body: Record<string, unknown>) {
  const form = new FormData()
  const dataUrl = String(body.dataUrl ?? '')
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
  const contentType = match?.[1] ?? 'image/jpeg'
  const bytes = match ? Buffer.from(match[2], 'base64') : Buffer.alloc(0)
  form.set('hosted', 'false')
  form.set('name', String(body.name ?? 'photo.jpg'))
  form.set('file', new Blob([bytes], { type: contentType }), String(body.name ?? 'photo.jpg'))
  return form
}

export type InboundChange = {
  eventId: string
  kind: 'contact' | 'appointment' | 'opportunity'
  remoteId: string
  updatedAt: string
  name?: string
  phone?: string
  email?: string
  dnd?: boolean
  tags?: string[]
  startTime?: string
  stage?: string
}

export function parseInbound(body: Record<string, unknown>): InboundChange {
  const kindRaw = String(body.type ?? body.kind ?? '')
  const kind = kindRaw.toLowerCase().includes('appoint')
    ? 'appointment'
    : kindRaw.toLowerCase().includes('opportun')
      ? 'opportunity'
      : 'contact'
  const remoteId = String(body.id ?? body.contactId ?? body.appointmentId ?? body.opportunityId ?? '')
  const eventId = String(body.eventId ?? `${kind}:${remoteId}:${String(body.updatedAt ?? body.dateUpdated ?? '')}`)
  return {
    eventId,
    kind,
    remoteId,
    updatedAt: String(body.updatedAt ?? body.dateUpdated ?? new Date().toISOString()),
    name: typeof body.name === 'string' ? body.name : undefined,
    phone: typeof body.phone === 'string' ? body.phone : undefined,
    email: typeof body.email === 'string' ? body.email : undefined,
    dnd: body.dnd === true,
    tags: Array.isArray(body.tags) ? body.tags.map((tag) => String(tag)) : undefined,
    startTime: typeof body.startTime === 'string' ? body.startTime : undefined,
    stage: typeof body.pipelineStageId === 'string'
      ? body.pipelineStageId
      : typeof body.pipelineStage === 'string'
        ? body.pipelineStage
        : typeof body.stage === 'string' ? body.stage : undefined,
  }
}
