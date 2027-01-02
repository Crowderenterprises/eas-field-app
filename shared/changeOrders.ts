import { round2 } from './format.ts'
import { lineAmount } from './selectors.ts'
import type { ChangeOrder, ChangeOrderDiff, ChangeOrderLine, Job, JobLine, StoreData } from './types.ts'

export const UPSELL_IDS = ['cat_dryer', 'cat_uv', 'cat_coil', 'cat_cap'] as const

export function lineTotal(lines: { price: number; quantity?: number | null }[]): number {
  return round2(lines.reduce((sum, line) => sum + lineAmount(line), 0))
}

export function snapshotLines(lines: JobLine[]): ChangeOrderLine[] {
  return lines.map((line) => ({
    id: line.id,
    catalogId: line.catalogId,
    name: line.name,
    description: line.description ?? '',
    quantity: line.quantity || 1,
    price: line.price,
  }))
}

export function diffLines(before: ChangeOrderLine[], after: ChangeOrderLine[]) {
  const added: ChangeOrderDiff[] = []
  const removed: ChangeOrderDiff[] = []
  const changed: ChangeOrderDiff[] = []
  const beforeById = new Map(before.map((line) => [line.id, line]))
  const afterIds = new Set(after.map((line) => line.id))
  for (const line of after) {
    const previous = beforeById.get(line.id)
    if (!previous) {
      added.push({ kind: 'added', name: line.name, detail: line.description || `Qty ${line.quantity}`, price: lineAmount(line) })
      continue
    }
    if (previous.price !== line.price || previous.quantity !== line.quantity || previous.name !== line.name || previous.description !== line.description) {
      const bits = []
      if (previous.quantity !== line.quantity) bits.push(`qty ${previous.quantity} to ${line.quantity}`)
      if (previous.price !== line.price) bits.push(`$${previous.price.toFixed(2)} to $${line.price.toFixed(2)}`)
      if (previous.name !== line.name) bits.push('name updated')
      if (previous.description !== line.description) bits.push(line.description || 'description cleared')
      changed.push({
        kind: 'changed',
        name: line.name,
        detail: bits.join(', ') || 'Updated',
        price: round2(lineAmount(line) - lineAmount(previous)),
      })
    }
  }
  for (const line of before) {
    if (!afterIds.has(line.id)) {
      removed.push({ kind: 'removed', name: line.name, detail: line.description || `Qty ${line.quantity}`, price: lineAmount(line) })
    }
  }
  return { added, removed, changed }
}

export function pendingChangeOrder(data: Pick<StoreData, 'changeOrders'>, jobId: string): ChangeOrder | undefined {
  return (data.changeOrders ?? []).find((order) => order.jobId === jobId && order.status === 'pending')
}

export function signedChangeOrders(data: Pick<StoreData, 'changeOrders'>, jobId: string): ChangeOrder[] {
  return (data.changeOrders ?? []).filter((order) => order.jobId === jobId && order.status === 'signed').sort((a, b) => a.number - b.number)
}

export function changeOrderDue(data: Pick<StoreData, 'changeOrders' | 'payments'>, job: Job): number {
  const pending = pendingChangeOrder(data, job.id)
  if (!pending) return 0
  const paid = (data.payments ?? []).filter((payment) => payment.jobId === job.id && payment.status === 'succeeded').reduce((sum, payment) => sum + payment.amount, 0)
  return round2(Math.max(0, pending.newTotal - paid))
}
