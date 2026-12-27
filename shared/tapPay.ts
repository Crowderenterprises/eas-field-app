import { surchargePlanFromEnv, type SurchargePlan } from './billing.ts'
import { round2 } from './format.ts'
import { jobPayCode } from './jobNumber.ts'

const TAP_DESCRIPTION_LIMIT = 200

export function tapDescription(input: { jobId: string; jobNumber?: number | null; customerName: string; services: string[]; date: string }): string {
  const code = tapReference(input.jobId, input.jobNumber)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? `${input.date.slice(5, 7)}/${input.date.slice(8, 10)}` : input.date.slice(0, 5)
  const name = input.customerName.replace(/\s+/g, ' ').trim() || 'Customer'
  const services = input.services.map((service) => service.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const tail = ` | ${date}`
  let head = `${code} | ${name}`
  const room = TAP_DESCRIPTION_LIMIT - tail.length
  if (head.length > room - 3) head = `${head.slice(0, Math.max(code.length + 3, room - 3)).trimEnd()}…`
  const serviceRoom = TAP_DESCRIPTION_LIMIT - head.length - tail.length - 3
  const list = fitServiceList(services, Math.max(0, serviceRoom))
  const text = list ? `${head} | ${list}${tail}` : `${head}${tail}`
  return text.length <= TAP_DESCRIPTION_LIMIT ? text : text.slice(0, TAP_DESCRIPTION_LIMIT)
}

function fitServiceList(services: string[], budget: number): string {
  if (services.length === 0 || budget < 3) return ''
  const kept: string[] = []
  for (let index = 0; index < services.length; index += 1) {
    const extra = services.length - index - 1
    const next = kept.length === 0 ? services[index] : `${kept.join(', ')}, ${services[index]}`
    const withMore = extra > 0 ? `${next}, +${extra} more` : next
    if (withMore.length <= budget) {
      kept.push(services[index])
      continue
    }
    if (kept.length === 0) return extra > 0 ? `+${services.length} more`.slice(0, budget) : services[index].slice(0, budget)
    return `${kept.join(', ')}, +${services.length - kept.length} more`.slice(0, budget)
  }
  return kept.join(', ')
}

export function tapReference(jobId: string, jobNumber?: number | null): string {
  return jobPayCode({ id: jobId, jobNumber })
}

export function readTapReference(text: string): string | null {
  const match = text.toUpperCase().match(/\bEAS-([A-Z0-9_]+)\b/)
  return match ? match[1].toLowerCase() : null
}

export function jobIdForTapReference(jobs: Array<string | { id: string; jobNumber?: number | null }>, reference: string): string | null {
  const shortId = reference.toLowerCase().replace(/^eas-/, '')
  for (const job of jobs) {
    const id = typeof job === 'string' ? job : job.id
    const number = typeof job === 'string' ? null : job.jobNumber
    if (typeof number === 'number' && String(number) === shortId) return id
    if (tapReference(id).toLowerCase() === `eas-${shortId}` || id.toLowerCase() === shortId || id.toLowerCase() === `job_${shortId}`) return id
  }
  return null
}

export function tapCreditFee(_balance: number, _plan: SurchargePlan = surchargePlanFromEnv()): number {
  return 0
}

export function tapAmountMatches(balance: number, charged: number, plan: SurchargePlan = surchargePlanFromEnv()): boolean {
  if (Math.abs(charged - balance) < 0.001) return true
  const fee = tapCreditFee(balance, plan)
  return fee > 0 && Math.abs(charged - round2(balance + fee)) < 0.001
}

export function tapChargeSplit(balance: number, charged: number, feeCents?: number, tipCents?: number, plan: SurchargePlan = surchargePlanFromEnv()): { amount: number; surcharge: number; tip: number } {
  if (feeCents != null && tipCents != null && Number.isFinite(feeCents) && Number.isFinite(tipCents)) {
    const fee = round2(feeCents / 100)
    const tip = round2(tipCents / 100)
    if (Math.abs(charged - round2(balance + fee + tip)) < 0.001) {
      return { amount: balance, surcharge: fee, tip }
    }
  }
  const fee = tapCreditFee(balance, plan)
  if (fee > 0 && Math.abs(charged - round2(balance + fee)) < 0.001) {
    return { amount: balance, surcharge: fee, tip: 0 }
  }
  if (charged + 0.001 >= balance) {
    return { amount: balance, surcharge: 0, tip: round2(Math.max(0, charged - balance)) }
  }
  return { amount: charged, surcharge: 0, tip: 0 }
}
