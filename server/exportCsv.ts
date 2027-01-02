import { jobPayCode } from '../shared/jobNumber.ts'
import { scrubPartnerText } from '../shared/partnerPrivacy.ts'
import { jobPrice, payoutBreakdown, techStatement } from '../shared/selectors.ts'
import { SETTLED_OUTSIDE_APP, settledOutsideApp } from '../shared/settledHistory.ts'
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
    ['id', 'date', 'start', 'end', 'status', 'source', 'customer', 'technician', 'price', 'settlement'],
    data.jobs.map((job) => {
      const customer = data.customers.find((entry) => entry.id === job.customerId)
      const tech = data.techs.find((entry) => entry.id === job.techId)
      return [job.id, job.date, job.start, job.end, job.status, job.source, customer?.name ?? '', tech?.name ?? '', jobPrice(job), settledOutsideApp(job, data) ? SETTLED_OUTSIDE_APP : '']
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

export function payoutsCsv(data: StoreData, week: { start: string; end: string; payoutDate?: string }, techId?: string, options?: { techView?: boolean }) {
  const techView = options?.techView === true
  const techs = data.techs.filter((tech) => tech.active && (!techId || tech.id === techId))
  const rows: Array<Array<string | number | null | undefined>> = []
  for (const tech of techs) {
    const breakdown = payoutBreakdown(data, tech.id, week)
    const statement = techStatement(data, tech.id, week)
    if (!breakdown || !statement) continue
    const status = (data.payoutWeeks ?? []).find((row) => row.techId === tech.id && row.weekStart === week.start)?.status ?? 'pending'
    rows.push([
      tech.name,
      week.start,
      week.end,
      week.payoutDate ?? '',
      status,
      breakdown.jobs,
      breakdown.collected.toFixed(2),
      breakdown.commission.toFixed(2),
      breakdown.cardTips.toFixed(2),
      breakdown.refunds.toFixed(2),
      breakdown.cashHeld.toFixed(2),
      breakdown.net.toFixed(2),
      '',
      '',
      '',
      '',
    ])
    for (const line of statement.lines) {
      const job = data.jobs.find((entry) => entry.id === line.jobId)
      const hideMath = techView && (line.source === 'mister_brush' || line.partner > 0)
      rows.push([
        tech.name,
        week.start,
        week.end,
        week.payoutDate ?? '',
        status,
        '',
        hideMath ? '' : line.amount.toFixed(2),
        line.commission.toFixed(2),
        line.tip.toFixed(2),
        '',
        '',
        '',
        line.jobCode || (job ? jobPayCode(job) : line.jobId),
        line.date,
        data.customers.find((customer) => customer.id === line.customerId)?.name ?? '',
        hideMath ? '' : (techView ? scrubPartnerText(line.calculation) : line.calculation),
      ])
    }
    for (const job of data.jobs.filter((entry) => entry.techId === tech.id && settledOutsideApp(entry, data) && entry.date >= week.start && entry.date <= week.end)) {
      rows.push([
        tech.name,
        week.start,
        week.end,
        week.payoutDate ?? '',
        status,
        '',
        '',
        '0.00',
        '',
        '',
        '',
        '',
        jobPayCode(job),
        job.date,
        data.customers.find((customer) => customer.id === job.customerId)?.name ?? '',
        SETTLED_OUTSIDE_APP,
      ])
    }
  }
  const csv = table(
    ['technician', 'weekStart', 'weekEnd', 'payDate', 'status', 'jobs', 'services', 'commission', 'tips', 'refunds', 'cashHeldByTech', 'net', 'job', 'jobDate', 'customer', 'calculation'],
    rows,
  )
  return techView ? scrubPartnerText(csv) : csv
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
