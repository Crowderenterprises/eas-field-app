const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'dr'])

/** Short tech label. An honorific keeps the full name, so "Mr. Crowder" stays "Mr. Crowder". */
export function techShortName(name: string | null | undefined, fallback = 'the technician'): string {
  const full = (name ?? '').trim().replace(/\s+/g, ' ')
  if (!full) return fallback
  const first = full.split(' ')[0] ?? ''
  const bare = first.replace(/\.$/, '').toLowerCase()
  if (HONORIFICS.has(bare)) return full
  return first
}
