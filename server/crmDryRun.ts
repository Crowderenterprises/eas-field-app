import { isDnd } from '../shared/selectors.ts'
import type { StoreData } from '../shared/types.ts'
import { payloadFor } from './crm.ts'
import { photoFile } from './highlevelSync.ts'

export type CrmDryRunRow = {
  id: string
  kind: string
  summary: string
  customerContact: 'not_sent' | 'suppressed'
  contact: { name: string; phone: string; email: string }
  note: string
  tags: string[]
  invoice: null | {
    jobId: string
    lines: { name: string; price: number }[]
    photos: { label: string; kind: string; fileName: string; byteLength: number; wouldUpload: true }[]
  }
  wouldMessageCustomer: false
  wouldSend: false
}

export function crmDryRun(data: StoreData): CrmDryRunRow[] {
  return (data.crmOutbox ?? []).map((event) => {
    const payload = payloadFor(data, event)
    const job = event.jobId ? data.jobs.find((entry) => entry.id === event.jobId) : undefined
    const dnd = Boolean(job && isDnd(job)) || event.customerContact === 'suppressed'
    const invoice = job
      ? {
          jobId: job.id,
          lines: job.lines.map((line) => ({ name: line.name, price: line.price })),
          photos: data.photos.filter((photo) => photo.jobId === job.id).map((photo) => {
            const file = photoFile(photo)
            return { label: photo.label, kind: photo.kind, fileName: file.fileName, byteLength: file.byteLength, wouldUpload: true as const }
          }),
        }
      : null
    return {
      id: event.id,
      kind: event.kind,
      summary: event.summary,
      customerContact: dnd ? 'suppressed' : 'not_sent',
      contact: {
        name: dnd ? '' : payload.customerName,
        phone: dnd ? '' : payload.phone,
        email: dnd ? '' : payload.email,
      },
      note: dnd
        ? `${event.summary} Mister Brush job. Do not message this customer.`
        : `${event.summary} No customer text or email was sent.`,
      tags: dnd ? ['mister brush', 'do-not-disturb'] : ['express-air'],
      invoice,
      wouldMessageCustomer: false,
      wouldSend: false,
    }
  })
}
