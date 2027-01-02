/** Matching helpers for Chase "You received money with Zelle" alerts. */

export const DEFAULT_ZELLE_IGNORE_SENDERS = [
  'YE ALLPOINT SERVICES',
  'TAD CLEANING',
  'BEN ZOHAR CROWDER',
  'BEN CROWDER',
  'QUENTAVAISE CROWDER',
  'CROWDER AIR SOLUTIONS',
]

/** Upper case, accents removed, punctuation to spaces, single spaces. */
export function normalizeName(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function isIgnoredZelleSender(sender: string, ignoreList: string[]): boolean {
  const name = normalizeName(sender)
  if (!name) return false
  return ignoreList.some((entry) => {
    const needle = normalizeName(entry)
    return needle.length > 0 && name.includes(needle)
  })
}

/** Job numbers such as EAS-1038, EAS 1038 or eas1038 in the memo. */
export function jobNumbersInMemo(memo: string | null | undefined): number[] {
  const found = new Set<number>()
  for (const match of String(memo ?? '').toUpperCase().matchAll(/\bEAS[\s#:.-]*(\d{3,6})\b/g)) {
    found.add(Number(match[1]))
  }
  return [...found]
}

const SUFFIXES = new Set(['JR', 'SR', 'II', 'III', 'IV'])

function nameTokens(value: string): string[] {
  const tokens = normalizeName(value).split(' ').filter(Boolean)
  while (tokens.length > 2 && SUFFIXES.has(tokens[tokens.length - 1]!)) tokens.pop()
  return tokens
}

/**
 * Sender name from the Chase alert vs the customer linked to the job.
 * Chase gives only the name, so the name is the identity check: same full name, or the same first and last
 * name (middle names ignored), in either order. Spelling must match; a different person does not match.
 */
export function zelleNameMatches(sender: string, customer: string): boolean {
  const a = normalizeName(sender)
  const b = normalizeName(customer)
  if (!a || !b) return false
  if (a === b) return true
  const at = nameTokens(sender)
  const bt = nameTokens(customer)
  if (at.length < 2 || bt.length < 2) return false
  const af = at[0]!
  const al = at[at.length - 1]!
  const bf = bt[0]!
  const bl = bt[bt.length - 1]!
  if (af === bf && al === bl) return true
  return af === bl && al === bf
}

/** "$150.00", "150", 150 all become 150. Returns null when it is not a positive amount. */
export function parseZelleAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null
  const raw = String(value ?? '').replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null
  const amount = Number(raw)
  return amount > 0 ? Math.round(amount * 100) / 100 : null
}

export function sameMoney(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005
}
