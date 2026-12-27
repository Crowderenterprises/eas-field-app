export function quantityDraft(next: string): string {
  return next.replace(/\D/g, '').slice(0, 3)
}

export function commitQuantity(text: string): number {
  const digits = text.replace(/\D/g, '')
  const value = Number(digits)
  if (!digits || !Number.isFinite(value) || value < 1) return 1
  return Math.min(999, Math.floor(value))
}

export function priceDraft(next: string): string {
  const cleaned = next.replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  if (rest.length === 0) return whole.slice(0, 7)
  return `${whole.slice(0, 7)}.${rest.join('').slice(0, 2)}`
}

export function commitPrice(text: string, previous = 0): number {
  const trimmed = text.trim()
  if (!trimmed || trimmed === '.') return previous
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) return previous
  return Math.round(value * 100) / 100
}

/** Job line prices start at $1. */
export function commitLinePrice(text: string, previous = 1): number {
  const next = commitPrice(text, previous)
  if (!Number.isFinite(next) || next < 1) return previous >= 1 ? previous : 1
  return next
}
