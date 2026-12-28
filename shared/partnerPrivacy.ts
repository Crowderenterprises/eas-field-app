const PARTNER = /mister[\s_-]*brush/i

export function mentionsPartner(value: string): boolean {
  return PARTNER.test(value)
}

export function scrubPartnerText(value: string): string {
  if (!PARTNER.test(value) && !/misterBrush/i.test(value)) return value
  return value
    .replace(/Not sent \(Mister Brush\/DND\)/gi, 'Not sent')
    .replace(/Not texted\. Mister Brush\.?/gi, 'Not texted. Do not text.')
    .replace(/Not emailed\. Mister Brush\.?/gi, 'Not emailed. Do not text.')
    .replace(/Not sent\. Mister Brush\.?/gi, 'Not sent. Do not text.')
    .replace(/Mister Brush jobs are do-not-disturb\.?\s*/gi, 'This customer is do-not-disturb. ')
    .replace(/Mister Brush \/ do not text\.?\s*/gi, '')
    .replace(/Mister Brush - do not text/gi, 'Do not text')
    .replace(/Mister Brush share [\d.]+ came off first\.?/gi, '')
    .replace(/mister[\s_-]*brush(?:['’]s)?/gi, '')
    .replace(/misterBrushSplit/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,])/g, '$1')
    .replace(/\s+\./g, '.')
    .trim()
}

function blockedCustomerIds(value: unknown): Set<string> {
  const ids = new Set<string>()
  if (!value || typeof value !== 'object') return ids
  const customers = (value as { customers?: { id?: string; notes?: string; tags?: unknown[] }[] }).customers
  if (!Array.isArray(customers)) return ids
  for (const customer of customers) {
    const tagMatch = Array.isArray(customer?.tags) && customer.tags.some((t) => mentionsPartner(String(t)))
    if (customer?.id && (mentionsPartner(customer.notes ?? '') || tagMatch)) ids.add(customer.id)
  }
  return ids
}

function walk(value: unknown, blocked: Set<string>): unknown {
  if (typeof value === 'string') return scrubPartnerText(value)
  if (Array.isArray(value)) return value.map((entry) => walk(entry, blocked))
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (key === 'misterBrushSplit' || key === 'misterBrush') continue
    if (key === 'tags' && Array.isArray(entry)) {
      next[key] = entry.filter((tag) => !mentionsPartner(String(tag))).map((tag) => walk(tag, blocked))
      continue
    }
    if ((key === 'notes' || key === 'officeNotes' || key === 'customerNotes') && typeof entry === 'string' && mentionsPartner(entry)) {
      next[key] = /do not text|do not message|do-not-disturb/i.test(entry) ? 'Do not text the customer.' : scrubPartnerText(entry)
      continue
    }
    next[key] = walk(entry, blocked)
  }
  const hasPartnerTag = Array.isArray(record.tags) && record.tags.some((tag) => mentionsPartner(String(tag)))
  if (typeof next.customerId === 'string' && (record.source === 'mister_brush' || hasPartnerTag || blocked.has(next.customerId) || next.doNotMessage === true)) {
    next.source = 'direct'
    next.doNotMessage = true
  }
  return next
}

export function hidePartnerFromTech<T>(value: T): T {
  const clone = structuredClone(value)
  return walk(clone, blockedCustomerIds(clone)) as T
}
