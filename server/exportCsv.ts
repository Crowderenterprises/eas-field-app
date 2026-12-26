import { jobPrice } from '../shared/selectors.ts'
import type { StoreData } from '../shared/types.ts'

function cell(value: string | number | null | undefined) {
  const text = value == null ? '' : String(value)
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`
  return text
}

function table(headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  return [headers.join(','), ...rows.map((row) => row.map(cell).join(','))].join('\n') + '\n'
}

export function jobsCsv(data: StoreData) {
  return table(
    ['id', 'date', 'start', 'end', 'status', 'source', 'customer', 'technician', 'price'],
    data.jobs.map((job) => {
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const tech = data.techs.find((entry) => entry.id === job.techId)
      return [job.id, job.date, job.start, job.end, job.status, job.source, customer?.name ?? '', tech?.name ?? '', jobPrice(job)]
    }),
  )
}

export function invoicesCsv(data: StoreData) {
  return table(
    ['id', 'number', 'jobId', 'customer', 'balance', 'surcharge', 'tip', 'total', 'method', 'createdAt'],
    (data.invoices ?? []).map((invoice) => [
      invoice.id,
      invoice.number,
      invoice.jobId,
      invoice.customerName,
      invoice.balance,
      invoice.surcharge,
      invoice.tip,
      invoice.total,
      invoice.method,
      invoice.createdAt,
    ]),
  )
}

export function paymentsCsv(data: StoreData) {
  return table(
    ['id', 'jobId', 'method', 'status', 'amount', 'surcharge', 'tip', 'reference', 'createdAt', 'confirmedAt'],
    data.payments.map((payment) => [
      payment.id,
      payment.jobId,
      payment.method,
      payment.status,
      payment.amount,
      payment.surcharge,
      payment.tip,
      payment.reference,
      payment.createdAt,
      payment.confirmedAt,
    ]),
  )
}
