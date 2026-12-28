import { addDays, eachDate, moneyMul, nyDateISO, round2, weekdayShort, weekRange } from './format.ts'
import { jobPayCode } from './jobNumber.ts'
import { materialsTotal, payModeLabel } from './payRules.ts'
import { settledOutsideApp } from './settledHistory.ts'
import type { Job, JobMoney, Payment, PayMethod, PayMode, StoreData } from './types.ts'

/** Service dollars refunded on a payment. Tips and the card surcharge stay out of commission. */
export function serviceRefund(payment: Payment): number {
  const refunded = payment.refundedAmount ?? 0
  const surchargeBack = payment.surchargeRefunded ?? 0
  return round2(Math.min(payment.amount, Math.max(0, refunded - surchargeBack)))
}

export function netService(payment: Payment): number {
  return round2(Math.max(0, payment.amount - serviceRefund(payment)))
}

/** Quantity on a line. Lines saved before quantity existed, or with no quantity, count as 1. */
export function lineQuantity(line: { quantity?: number | null }): number {
  const quantity = Number(line.quantity)
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1
}

/** Line amount = quantity x unit price. The Price field on a line is the price for one. */
export function lineAmount(line: { price: number; quantity?: number | null }): number {
  return round2((Number(line.price) || 0) * lineQuantity(line))
}

export function jobPrice(job: Job): number {
  return round2(job.lines.reduce((sum, line) => sum + lineAmount(line), 0))
}

export function jobMoney(data: StoreData, job: Job): JobMoney {
  const price = jobPrice(job)
  const payments = data.payments.filter((p) => p.jobId === job.id)
  const links = data.links.filter((l) => l.jobId === job.id)
  const succeeded = payments.filter((p) => p.status === 'succeeded')
  const paidAmount = round2(succeeded.reduce((sum, p) => sum + netService(p), 0))
  const tipAmount = round2(succeeded.reduce((sum, p) => sum + p.tip, 0))
  const balance = round2(Math.max(0, price - paidAmount))
  const pending = payments.some((p) => p.status === 'pending')
  const linkSent = links.some((l) => l.sentVia)
  let state: JobMoney['state']
  if (paidAmount > 0 && balance <= 0) state = 'paid'
  else if (paidAmount > 0) state = 'partial'
  else if (pending) state = 'pending'
  else if (linkSent) state = 'link_sent'
  else if (job.paymentUnknown) state = 'unknown'
  else state = 'unpaid'
  return { price, paidAmount, tipAmount, balance, state }
}

export function jobOnBoard(job: Job): boolean {
  return job.status !== 'cancelled'
}

export function isDnd(job: Job): boolean {
  return job.source === 'mister_brush' || job.doNotMessage === true
}

export type StatementLine = {
  paymentId: string
  jobId: string
  jobCode: string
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
  hideBreakdown?: boolean
}

function tipShareFor(tech: NonNullable<ReturnType<typeof techRecord>>, job: Job | undefined, tip: number): number {
  const terms = job?.payTerms
  const enabled = terms ? terms.tipsEnabled : tech.tipsEnabled !== false
  if (!enabled) return 0
  const split = terms?.tipSplit ?? tech.tipSplit ?? 'tech'
  const share = split === 'house' ? 0 : split === 'split' ? (terms?.tipTechShare ?? tech.tipTechShare ?? 0.5) : 1
  return tip * share
}

function techRecord(data: StoreData, techId: string) {
  return data.techs.find((entry) => entry.id === techId) ?? null
}

export type PayWeek = { start: string; end: string; payoutDate?: string }

function paymentDay(payment: Payment) {
  return nyDateISO(new Date(payment.createdAt))
}

function inPayWeek(payment: Payment, week?: PayWeek) {
  if (!week) return true
  const day = paymentDay(payment)
  return day >= week.start && day <= week.end
}

export function techStatement(data: StoreData, techId: string, week?: PayWeek) {
  const tech = techRecord(data, techId)
  if (!tech) return null
  const lines: StatementLine[] = []
  const flatPaid = new Set<string>()
  const expressJobs = new Map<string, Payment[]>()
  for (const payment of data.payments) {
    if (payment.status !== 'succeeded' || !inPayWeek(payment, week)) continue
    const job = data.jobs.find((j) => j.id === payment.jobId)
    if (!job || job.techId !== techId || job.paymentUnknown || settledOutsideApp(job, data)) continue
    if (job.source !== 'mister_brush') {
      const group = expressJobs.get(job.id) ?? []
      group.push(payment)
      expressJobs.set(job.id, group)
      continue
    }
    const service = netService(payment)
    const refunded = serviceRefund(payment)
    const partner = moneyMul(service, data.settings.misterBrushSplit)
    const terms = job.payTerms
    const rate = terms?.commissionRate ?? tech.commissionRate
    const payMode = terms?.mode ?? tech.payMode ?? 'percent'
    const jobTotal = jobPrice(job)
    const materials = payMode === 'percent_after_materials' ? round2(materialsTotal(job, data.catalog)) : 0
    const materialsShare = jobTotal > 0 ? round2(materials * (service / jobTotal)) : 0
    const commissionable = round2(Math.max(0, service - materialsShare))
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
    if (refunded > 0) calculation += ` Refunded services ${refunded.toFixed(2)} came off first.`
    calculation += ` Mister Brush share ${partner.toFixed(2)} came off first.`
    lines.push({
      paymentId: payment.id,
      jobId: job.id,
      jobCode: jobPayCode(job),
      date: job.date,
      customerId: job.customerId,
      source: job.source,
      amount: service,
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
  for (const [jobId, payments] of expressJobs) {
    const job = data.jobs.find((entry) => entry.id === jobId)
    if (!job) continue
    const last = payments[payments.length - 1]
    const terms = job.payTerms
    const rate = terms?.commissionRate ?? tech.commissionRate
    const payMode = terms?.mode ?? tech.payMode ?? 'percent'
    const jobTotal = jobPrice(job)
    const materials = payMode === 'percent_after_materials' ? round2(materialsTotal(job, data.catalog)) : 0
    const collected = round2(payments.reduce((sum, payment) => sum + netService(payment), 0))
    const refunded = round2(payments.reduce((sum, payment) => sum + serviceRefund(payment), 0))
    const materialsShare = jobTotal > 0 ? round2(materials * (collected / jobTotal)) : 0
    const commissionBase = round2(Math.max(0, collected - materialsShare))
    let commission = moneyMul(commissionBase, rate)
    let calculation = `${payModeLabel(payMode)}. Commission base is the job service amount collected after discounts, ${commissionBase.toFixed(2)}, excluding tips, card surcharge, and sales tax. Rate ${Math.round(rate * 100)}%. Rounded to the cent once for this job.`
    if (payMode === 'percent_after_materials') {
      calculation = `${payModeLabel(payMode)}. Job total ${jobTotal.toFixed(2)}, parts and materials ${materials.toFixed(2)}, collected services ${collected.toFixed(2)}, commission base ${commissionBase.toFixed(2)} at ${Math.round(rate * 100)}%. Rounded to the cent once for this job.`
    }
    if (refunded > 0) calculation += ` Refunded services ${refunded.toFixed(2)} came off the commission base.`
    if (payMode === 'flat') {
      const flats = terms?.flatByItem ?? tech.flatByItem ?? {}
      commission = round2(job.lines.reduce((sum, line) => sum + (line.catalogId ? (flats[line.catalogId] ?? 0) : 0), 0))
      calculation = `${payModeLabel('flat')}. Flat pay ${commission.toFixed(2)} for this job.`
    }
    lines.push({
      paymentId: last.id,
      jobId: job.id,
      jobCode: jobPayCode(job),
      date: job.date,
      customerId: job.customerId,
      source: job.source,
      amount: collected,
      tip: round2(payments.reduce((sum, payment) => sum + payment.tip, 0)),
      partner: 0,
      commission,
      method: last.method,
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
    return sum + tipShareFor(tech, job, line.tip)
  }, 0))
  const paidOut = round2(data.payouts.filter((p) => p.techId === techId).reduce((sum, p) => sum + p.amount, 0))
  const ledger = cashLedger(data, techId, earned, week)
  return { tech, lines, earned, tips, tipPay, paidOut, balance: round2(earned - paidOut), ...ledger }
}

export function cashLedger(data: StoreData, techId: string, earned: number, week?: PayWeek) {
  const tech = techRecord(data, techId)
  const jobIds = new Set(data.jobs.filter((job) => job.techId === techId && !job.paymentUnknown && !settledOutsideApp(job, data)).map((job) => job.id))
  const payments = data.payments.filter((payment) => payment.status === 'succeeded' && jobIds.has(payment.jobId) && inPayWeek(payment, week))
  const cashPayments = payments.filter((payment) => payment.method === 'cash')
  const cashCollected = round2(cashPayments.reduce((sum, payment) => sum + netService(payment), 0))
  const cashTips = round2(cashPayments.reduce((sum, payment) => sum + payment.tip, 0))
  const cardTips = round2(payments.filter((payment) => payment.method !== 'cash').reduce((sum, payment) => {
    const job = data.jobs.find((entry) => entry.id === payment.jobId)
    return sum + (tech ? tipShareFor(tech, job, payment.tip) : payment.tip)
  }, 0))
  const handedIn = round2((data.cashHandoffs ?? []).filter((row) => {
    if (row.techId !== techId) return false
    if (!week) return true
    if (row.weekStart) return row.weekStart === week.start
    const day = nyDateISO(new Date(row.createdAt))
    const until = week.payoutDate ?? week.end
    return day >= week.start && day <= until
  }).reduce((sum, row) => sum + row.amount, 0))
  const cashHeld = round2(Math.max(0, cashCollected - handedIn))
  const net = round2(earned + cardTips - cashHeld)
  return { cashCollected, cashTips, cardTips, handedIn, cashHeld, net }
}

/** Display figures taken from the existing weekly statement. Net stays commission + card tips − cash held. */
export function payoutBreakdown(data: StoreData, techId: string, week?: PayWeek) {
  const statement = techStatement(data, techId, week)
  if (!statement) return null
  const techJobIds = new Set(data.jobs.filter((job) => job.techId === techId && !job.paymentUnknown && !settledOutsideApp(job, data)).map((job) => job.id))
  const refunds = round2(data.payments
    .filter((payment) => payment.status === 'succeeded' && techJobIds.has(payment.jobId) && inPayWeek(payment, week))
    .reduce((sum, payment) => sum + serviceRefund(payment), 0))
  const jobs = new Set(statement.lines.map((line) => line.jobId)).size
  const collected = round2(statement.lines.reduce((sum, line) => sum + line.amount, 0))
  const partner = round2(statement.lines.reduce((sum, line) => sum + line.partner, 0))
  const materials = round2(statement.lines.reduce((sum, line) => sum + line.materials, 0))
  const rates = [...new Set(statement.lines.map((line) => line.rate))]
  const netFromParts = round2(statement.earned + statement.cardTips - statement.cashHeld)
  return {
    jobs,
    collected,
    rate: statement.tech.commissionRate,
    rates,
    commission: statement.earned,
    refunds,
    cardTips: statement.cardTips,
    cashTips: statement.cashTips,
    cashHeld: statement.cashHeld,
    partner,
    materials,
    net: statement.net,
    netFromParts,
  }
}

export function payoutGrandTotal(data: StoreData, week?: PayWeek) {
  return round2(data.techs.filter((tech) => tech.active).reduce((sum, tech) => sum + (techStatement(data, tech.id, week)?.net ?? 0), 0))
}

export function settlementReport(data: StoreData, start: string, end: string) {
  const jobs = data.jobs
    .filter((job) => job.status !== 'cancelled' && job.source === 'mister_brush' && job.date >= start && job.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  const settled = jobs.filter((job) => settledOutsideApp(job, data))
  const statementByTech = new Map<string, ReturnType<typeof techStatement>>()
  const techPayForJob = (job: Job) => {
    if (!job.techId) return 0
    if (!statementByTech.has(job.techId)) statementByTech.set(job.techId, techStatement(data, job.techId))
    const statement = statementByTech.get(job.techId)
    if (!statement) return 0
    return round2(statement.lines.filter((line) => line.jobId === job.id).reduce((sum, line) => sum + line.commission, 0))
  }
  const rows = jobs.filter((job) => !settledOutsideApp(job, data)).map((job) => {
    const money = jobMoney(data, job)
    const owed = moneyMul(money.paidAmount, data.settings.misterBrushSplit)
    const tech = job.techId ? techRecord(data, job.techId) : null
    const techRate = job.payTerms?.commissionRate ?? tech?.commissionRate ?? 0
    const techPay = techPayForJob(job)
    const ownerKeeps = round2(Math.max(0, money.paidAmount - owed - techPay))
    return {
      job,
      money,
      owed,
      techId: job.techId,
      techName: tech?.name ?? 'Unassigned',
      techRate,
      techPay,
      ownerKeeps,
    }
  })
  const owed = round2(rows.reduce((sum, row) => sum + row.owed, 0))
  const collected = round2(rows.reduce((sum, row) => sum + row.money.paidAmount, 0))
  const techPay = round2(rows.reduce((sum, row) => sum + row.techPay, 0))
  const ownerKeeps = round2(rows.reduce((sum, row) => sum + row.ownerKeeps, 0))
  const marked = data.settlements.find((s) => s.start === start && s.end === end) ?? null
  return { start, end, rows, settled, owed, collected, techPay, ownerKeeps, marked }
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
  const weekJobs = data.jobs.filter((job) => job.status !== 'cancelled' && job.date >= week.start && job.date <= week.end)
  const payDay = (iso: string) => nyDateISO(new Date(iso))
  const inWeek = (iso: string) => {
    const day = payDay(iso)
    return day >= week.start && day <= week.end
  }
  const weekPayments = data.payments.filter((p) => p.status === 'succeeded' && inWeek(p.createdAt))
  const revenue = round2(weekPayments.reduce((sum, p) => sum + netService(p), 0))
  const tips = round2(weekPayments.reduce((sum, p) => sum + p.tip, 0))
  const open = data.jobs.filter((job) => job.status === 'completed' && jobMoney(data, job).balance > 0 && jobMoney(data, job).state !== 'unknown')
  const unpaid = round2(open.reduce((sum, job) => sum + jobMoney(data, job).balance, 0))
  const pending = data.payments.filter((p) => p.status === 'pending' && p.method === 'zelle')
  const mb = settlementReport(data, week.start, week.end)
  const days = eachDate(week.start, week.end).map((date) => ({
    date,
    label: weekdayShort(date),
    jobs: data.jobs.filter((job) => job.status !== 'cancelled' && job.date === date).length,
    revenue: round2(
      data.payments
        .filter((p) => p.status === 'succeeded' && payDay(p.createdAt) === date)
        .reduce((sum, p) => sum + netService(p), 0),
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

