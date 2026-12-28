import { TZ, nyDateISO } from './format.ts'

/** One stored activity row. Stored text is never changed; this only shapes what the screen shows. */
export type ActivityLike = { id: string; jobId: string | null; text: string; createdAt: string }

export type ActivityRow = {
  id: string
  jobId: string | null
  createdAt: string
  /** Short Eastern time, e.g. "1:56 AM". */
  time: string
  /** Eastern calendar day, YYYY-MM-DD. */
  day: string
  text: string
  today: boolean
}

const ISO_STAMP = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))\b/g

export function easternTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(date)
}

export function easternDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return nyDateISO(date)
}

export function easternDayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** Replace raw ISO timestamps inside activity text with plain Eastern times. */
export function plainTimestamps(text: string): string {
  return text.replace(ISO_STAMP, (stamp) => easternTime(stamp) || stamp)
}

const CRM_DISCLAIMER = /\s*No customer text or email was sent\.?/gi

type CrmLine = { kind: 'held' | 'note'; summary: string; outcome: 'waiting' | 'sent' | 'not_sent' }

function parseCrmLine(text: string): CrmLine | null {
  const held = text.startsWith('Held for CRM: ')
  const note = text.startsWith('CRM note: ')
  if (!held && !note) return null
  let rest = text.slice(held ? 'Held for CRM: '.length : 'CRM note: '.length).replace(CRM_DISCLAIMER, '').trim()
  let outcome: CrmLine['outcome'] = 'waiting'
  if (/Waiting to send to HighLevel\.?$/i.test(rest)) {
    rest = rest.replace(/\s*Waiting to send to HighLevel\.?$/i, '')
  } else if (/Sent to HighLevel\.?$/i.test(rest)) {
    outcome = 'sent'
    rest = rest.replace(/\s*Sent to HighLevel\.?$/i, '')
  } else if (/Not sent\.?$/i.test(rest)) {
    outcome = 'not_sent'
    rest = rest.replace(/\s*Not sent\.?$/i, '')
  }
  return { kind: held ? 'held' : 'note', summary: rest.trim(), outcome }
}

function crmDisplay(line: CrmLine): string {
  const summary = plainTimestamps(line.summary).replace(/\s+$/, '')
  const end = /[.!?✓]$/.test(summary) ? '' : '.'
  if (line.outcome === 'waiting') return `Waiting to save in the CRM: ${summary}${end}`
  if (line.outcome === 'not_sent') return `CRM note not saved: ${summary}${end}`
  return `Note saved in CRM: ${summary}${end}`
}

type Channel = { channel: 'text' | 'email'; sent: boolean; reason: string }

function parseChannelLine(text: string): Channel | null {
  const trimmed = text.trim()
  if (trimmed === 'Texted') return { channel: 'text', sent: true, reason: '' }
  if (trimmed === 'Emailed') return { channel: 'email', sent: true, reason: '' }
  const match = /^(Not texted|Not emailed)\.?(?:\s+(.*))?$/.exec(trimmed)
  if (!match) return null
  return { channel: match[1] === 'Not texted' ? 'text' : 'email', sent: false, reason: (match[2] ?? '').trim() }
}

function channelPhrase(item: Channel): string {
  if (item.sent) return `by ${item.channel}`
  const reason = item.reason.replace(/\.$/, '')
  return `${item.channel} not sent${reason ? ` (${reason})` : ''}`
}

function mergeChannels(items: Channel[]): string {
  const text = items.find((item) => item.channel === 'text')
  const email = items.find((item) => item.channel === 'email')
  if (text?.sent && email?.sent) return 'On my way sent by text and email'
  if (text && email) {
    if (text.sent) return `On my way sent by text; ${channelPhrase(email)}`
    if (email.sent) return `On my way sent by email; ${channelPhrase(text)}`
    return `On my way: ${channelPhrase(text)}; ${channelPhrase(email)}`
  }
  const only = text ?? email!
  return only.sent ? `On my way sent by ${only.channel}` : `On my way: ${channelPhrase(only)}`
}

function cleanPlain(text: string): string {
  return plainTimestamps(text).replace(/\s{2,}/g, ' ').trim()
}

/**
 * Build the activity list for display.
 * - newest first (by createdAt, ties keep the later stored row first)
 * - "Held for CRM" rows disappear once the matching "CRM note" row exists for the same job
 * - bare "Texted" / "Emailed" rows written together become one "On my way sent by ..." row
 * - raw timestamps become Eastern times; the CRM-note disclaimer is dropped
 */
export function activityRows(entries: ActivityLike[], today: string): ActivityRow[] {
  const indexed = entries.map((entry, index) => ({ entry, index }))
  indexed.sort((a, b) => a.entry.createdAt.localeCompare(b.entry.createdAt) || a.index - b.index)

  const noteKeys = new Set<string>()
  for (const { entry } of indexed) {
    const crm = parseCrmLine(entry.text)
    if (crm?.kind === 'note') noteKeys.add(`${entry.jobId ?? ''}|${crm.summary}`)
  }

  type Built = { id: string; jobId: string | null; createdAt: string; text: string; order: number; channels?: Channel[] }
  const built: Built[] = []
  indexed.forEach(({ entry, index }) => {
    const crm = parseCrmLine(entry.text)
    if (crm) {
      if (crm.kind === 'held' && noteKeys.has(`${entry.jobId ?? ''}|${crm.summary}`)) return
      built.push({ id: entry.id, jobId: entry.jobId, createdAt: entry.createdAt, text: crmDisplay(crm), order: index })
      return
    }
    const channel = parseChannelLine(entry.text)
    if (channel) {
      const prev = built.at(-1)
      if (prev?.channels && prev.jobId === entry.jobId && prev.createdAt === entry.createdAt && !prev.channels.some((c) => c.channel === channel.channel)) {
        prev.channels.push(channel)
        prev.text = mergeChannels(prev.channels)
        return
      }
      built.push({ id: entry.id, jobId: entry.jobId, createdAt: entry.createdAt, text: mergeChannels([channel]), order: index, channels: [channel] })
      return
    }
    built.push({ id: entry.id, jobId: entry.jobId, createdAt: entry.createdAt, text: cleanPlain(entry.text), order: index })
  })

  built.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.order - a.order)
  return built.map((row) => {
    const day = easternDay(row.createdAt)
    return { id: row.id, jobId: row.jobId, createdAt: row.createdAt, time: easternTime(row.createdAt), day, text: row.text, today: day === today }
  })
}
