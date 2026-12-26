import { cardSurchargeAmount } from './billing.ts'
import { round2 } from './format.ts'

export function tapReference(jobId: string): string {
  const shortId = jobId.startsWith('job_') ? jobId.slice(4) : jobId
  return `EAS-${shortId}`
}

export function readTapReference(text: string): string | null {
  const match = text.toUpperCase().match(/\bEAS-([A-Z0-9_]+)\b/)
  return match ? match[1].toLowerCase() : null
}

export function jobIdForTapReference(jobIds: string[], reference: string): string | null {
  const shortId = reference.toLowerCase()
  return jobIds.find((id) => tapReference(id).toLowerCase() === `eas-${shortId}` || id.toLowerCase() === shortId || id.toLowerCase() === `job_${shortId}`) ?? null
}

export function tapAmountMatches(balance: number, charged: number, percent: number): boolean {
  if (Math.abs(charged - balance) < 0.001) return true
  const fee = cardSurchargeAmount(balance, percent)
  return fee > 0 && Math.abs(charged - round2(balance + fee)) < 0.001
}

export function tapChargeSplit(balance: number, charged: number, percent: number): { amount: number; surcharge: number; tip: number } {
  const fee = cardSurchargeAmount(balance, percent)
  if (fee > 0 && Math.abs(charged - round2(balance + fee)) < 0.001) {
    return { amount: balance, surcharge: fee, tip: 0 }
  }
  if (charged + 0.001 >= balance) {
    return { amount: balance, surcharge: 0, tip: round2(Math.max(0, charged - balance)) }
  }
  return { amount: charged, surcharge: 0, tip: 0 }
}
