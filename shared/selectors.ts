import { addDays, eachDate, moneyMul, nyDateISO, round2, weekdayShort, weekRange } from './format.ts'
import { materialsTotal, payModeLabel } from './payRules.ts'
import type { Job, JobMoney, PayMethod, PayMode, StoreData } from './types.ts'

export function jobPrice(job: Job): number {
  return round2(job.lines.reduce((sum, line) => sum + line.price, 0))
}

export function jobMoney(data: StoreData, job: Job): JobMoney {
  const price = jobPrice(job)
  const payments = data.payments.filter((p) => p.jobId === job.id)
  const links = data.links.filter((l) => l.jobId === job.id)
  const succeeded = payments.filter((p) => p.status === 'succeeded')
  const paidAmount = round2(succeeded.reduce((sum, p) => sum + p.amount, 0))
  const tipAmount = round2(succeeded.reduce((sum, p) => sum + p.tip, 0))
  const balance = round2(Math.max(0, price - paidAmount))
  const pending = payments.some((p) => p.status === 'pending')
  const linkSent = links.some((l) => l.sentVia)
  let state: JobMoney['state']
  if (paidAmount > 0 && balance <= 0) state = 'paid'
  else if (paidAmount > 0) state = 'partial'
  else if (pending) state = 'pending'
  else if (linkSent) state = 'link_sent'
  else state = 'unpaid'
  return { price, paidAmount, tipAmount, balance, state }
}

export function isDnd(job: Job): boolean {
  return job.source === 'mister_brush'
}

export type StatementLine = {
  paymentId: string
  jobId: string
  date: string
  customerId: string
  source: Job['source']
  amount: number
  tip: number
  partner: number
  commission: number
  method: PayMethod
  jobTotal: number
  materials: number
  commissionBase: number
  payMode: PayMode
  rate: number
  calculation: string
}

export function techStatement(data: StoreData, techId: string) {
  const tech = data.techs.find((t) => t.id === techId)
  if (!tech) return null
  const lines: StatementLine[] = []
  const flatPaid = new Set<string>()
  for (const payment of data.payments) {
    if (payment.status !== 'succeeded') continue
    const job = data.jobs.find((j) => j.id === payment.jobId)
    if (!job || job.techId !== techId) continue
    const partner = job.source === 'mister_brush' ? moneyMul(payment.amount, data.settings.misterBrushSplit) : 0
    const terms = job.payTerms
    const rate = terms?.commissionRate ?? tech.commissionRate
    const payMode = terms?.mode ?? tech.payMode ?? 'percent'
    const jobTotal = jobPrice(job)
    const materials = payMode === 'percent_after_materials' ? round2(materialsTotal(job, data.catalog)) : 0
    const materialsShare = jobTotal > 0 ? round2(materials * (payment.amount / jobTotal)) : 0
    const commissionable = round2(Math.max(0, payment.amount - materialsShare))
    const commissionBase = round2(Math.max(0, commissionable - partner))
    let commission = moneyMul(commissionBase, rate)
    let calculation = `${payModeLabel(payMode)}. Job total ${jobTotal.toFixed(2)} before tips and the card fee. Commission base ${commissionBase.toFixed(2)} at ${Math.round(rate * 100)}%.`
    if (payMode === 'percent_after_materials') {
      calculation = `${payModeLabel(payMode)}. Job total ${jobTotal.toFixed(2)}, parts and materials ${materials.toFixed(2)}, commission base ${commissionBase.toFixed(2)} at ${Math.round(rate * 100)}%.`
    }
    if (payMode === 'flat') {
      if (flatPaid.has(job.id)) {
        commission = 0
        calculation = 'Flat amount already counted on this job.'
      } else {
        flatPaid.add(job.id)
        const flats = terms?.flatByItem ?? tech.flatByItem ?? {}
        commission = round2(job.lines.reduce((sum, line) => sum + (line.catalogId ? (flats[line.catalogId] ?? 0) : 0), 0))
        calculation = `${payModeLabel('flat')}. Flat pay ${commission.toFixed(2)} for this job.`
      }
    }
    if (partner) calculation += ` Mister Brush share ${partner.toFixed(2)} came off first.`
    lines.push({
      paymentId: payment.id,
      jobId: job.id,
      date: job.date,
      customerId: job.customerId,
      source: job.source,
      amount: payment.amount,
      tip: payment.tip,
      partner,
      commission,
      method: payment.method,
      jobTotal,
      materials,
      commissionBase: payMode === 'flat' ? commission : commissionBase,
      payMode,
      rate,
      calculation,
    })
  }
  lines.sort((a, b) => b.date.localeCompare(a.date) || b.paymentId.localeCompare(a.paymentId))
  const earned = round2(lines.reduce((sum, line) => sum + line.commission, 0))
  const tips = round2(lines.reduce((sum, line) => sum + line.tip, 0))
  const tipPay = round2(lines.reduce((sum, line) => {
    const job = data.jobs.find((entry) => entry.id === line.jobId)
    const terms = job?.payTerms
    const enabled = terms ? terms.tipsEnabled : tech.tipsEnabled !== false
    if (!enabled) return sum
    const split = terms?.tipSplit ?? tech.tipSplit ?? 'tech'
    const share = split === 'house' ? 0 : split === 'split' ? (terms?.tipTechShare ?? tech.tipTechShare ?? 0.5) : 1
    return sum + line.tip * share
  }, 0))
  const paidOut = round2(data.payouts.filter((p) => p.techId === techId).reduce((sum, p) => sum + p.amount, 0))
  return { tech, lines, earned, tips, tipPay, paidOut, balance: round2(earned - paidOut) }
}

export function settlementReport(data: StoreData, start: string, end: string) {
  const jobs = data.jobs
    .filter((job) => job.source === 'mister_brush' && job.date >= start && job.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  const rows = jobs.map((job) => {
    const money = jobMoney(data, job)
    const owed = moneyMul(money.paidAmount, data.settings.misterBrushSplit)
    return { job, money, owed }
  })
  const owed = round2(rows.reduce((sum, row) => sum + row.owed, 0))
  const collected = round2(rows.reduce((sum, row) => sum + row.money.paidAmount, 0))
  const marked = data.settlements.find((s) => s.start === start && s.end === end) ?? null
  return { start, end, rows, owed, collected, marked }
}

export type Dashboard = {
  weekStart: string
  weekEnd: string
  jobsThisWeek: number
  revenue: number
  tips: number
  unpaid: number
  unpaidCount: number
  zelleWaiting: number
  zelleWaitingAmount: number
  misterBrushOwed: number
  booked: number
  days: { date: string; label: string; jobs: number; revenue: number }[]
}

export function dashboard(data: StoreData, todayISO: string): Dashboard {
  const week = weekRange(todayISO)
  const weekJobs = data.jobs.filter((job) => job.date >= week.start && job.date <= week.end)
  const payDay = (iso: string) => nyDateISO(new Date(iso))
  const inWeek = (iso: string) => {
    const day = payDay(iso)
    return day >= week.start && day <= week.end
  }
  const weekPayments = data.payments.filter((p) => p.status === 'succeeded' && inWeek(p.createdAt))
  const revenue = round2(weekPayments.reduce((sum, p) => sum + p.amount, 0))
  const tips = round2(weekPayments.reduce((sum, p) => sum + p.tip, 0))
  const open = data.jobs.filter((job) => job.status === 'completed' && jobMoney(data, job).balance > 0)
  const unpaid = round2(open.reduce((sum, job) => sum + jobMoney(data, job).balance, 0))
  const pending = data.payments.filter((p) => p.status === 'pending' && p.method === 'zelle')
  const mb = settlementReport(data, week.start, week.end)
  const days = eachDate(week.start, week.end).map((date) => ({
    date,
    label: weekdayShort(date),
    jobs: data.jobs.filter((job) => job.date === date).length,
    revenue: round2(
      data.payments
        .filter((p) => p.status === 'succeeded' && payDay(p.createdAt) === date)
        .reduce((sum, p) => sum + p.amount, 0),
    ),
  }))
  return {
    weekStart: week.start,
    weekEnd: week.end,
    jobsThisWeek: weekJobs.length,
    revenue,
    tips,
    unpaid,
    unpaidCount: open.length,
    zelleWaiting: pending.length,
    zelleWaitingAmount: round2(pending.reduce((sum, p) => sum + p.amount + p.tip, 0)),
    misterBrushOwed: mb.owed,
    booked: round2(weekJobs.reduce((sum, job) => sum + jobPrice(job), 0)),
    days,
  }
}

export function previousWeek(todayISO: string): { start: string; end: string } {
  const current = weekRange(todayISO)
  return weekRange(addDays(current.start, -1))
}

export function openShift(data: StoreData, techId: string) {
  return data.timeEntries.find((entry) => entry.techId === techId && entry.outAt === null) ?? null
}
