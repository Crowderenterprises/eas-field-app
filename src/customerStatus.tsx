import { JobDetailsCue } from './jobCardOpen.tsx'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDay, money } from '../shared/format.ts'
import { CUSTOMER_UPDATE_HINT, CUSTOMER_UPDATE_LABEL, CUSTOMER_UPDATE_STATUSES, followUpSortKey } from '../shared/customerStatus.ts'
import type { CustomerUpdateStatus, Job } from '../shared/types.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { ActionError, Sheet, usePage } from './ui.tsx'

function shortDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function clock(time: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return time
  const [h, m] = time.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return hour + ':' + String(m).padStart(2, '0') + ' ' + suffix
}

/** Chip showing the job's customer status (Follow up, Call back, ...). */
export function CustomerStatusChip({ job }: { job: Job }) {
  const update = job.customerUpdate
  if (!update) return null
  const when = update.date ? ' · ' + shortDay(update.date) + (update.time ? ' ' + clock(update.time) : '') : ''
  return (
    <span className={'chip cs-' + update.status} data-testid={'customer-status-chip-' + job.id}>
      {CUSTOMER_UPDATE_LABEL[update.status]}{when}
    </span>
  )
}

function whenLine(job: Job) {
  const update = job.customerUpdate
  if (!update) return ''
  const parts: string[] = []
  if (update.date) parts.push((update.status === 'reschedule_needed' ? 'Requested ' : '') + shortDay(update.date) + (update.time ? ' ' + clock(update.time) : ''))
  if (update.reason) parts.push(update.reason)
  if (update.note) parts.push(update.note)
  return parts.join(' · ')
}

/** "Update status" button and sheet on a job page. Sends nothing to the customer. */
export function CustomerStatusControl({ job }: { job: Job }) {
  const { session } = useSession()
  const save = useSave()
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<CustomerUpdateStatus | null>(null)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [saved, setSaved] = useState('')
  const dispatcher = session?.role === 'dispatcher'
  const update = job.customerUpdate ?? null

  function start(status: CustomerUpdateStatus) {
    setPick(status)
    const same = update?.status === status
    setDate(same ? update?.date ?? '' : '')
    setTime(same ? update?.time ?? '' : '')
    setAmount(same && update?.quotedAmount != null ? String(update.quotedAmount) : '')
    setNote(same ? update?.note ?? '' : '')
    setReason(same ? update?.reason ?? '' : '')
  }

  async function submit(status: CustomerUpdateStatus | 'cleared') {
    const body = status === 'cleared'
      ? { status: 'cleared' }
      : {
        status,
        date: status === 'lost' || status === 'cancelled' ? '' : date,
        time: status === 'lost' || status === 'cancelled' ? '' : time,
        ...(status === 'follow_up' && !dispatcher ? { quotedAmount: amount } : {}),
        note,
        reason,
      }
    const result = await save.run(() => save.post('/api/jobs/' + job.id + '/customer-status', body), job.id)
    if (result) {
      setSaved(status === 'cleared' ? 'Customer status cleared.' : 'Saved: ' + CUSTOMER_UPDATE_LABEL[status] + '. Nothing was sent to the customer.')
      setOpen(false)
      setPick(null)
    }
  }

  const showDate = pick === 'follow_up' || pick === 'call_back' || pick === 'reschedule_needed'
  const showReason = pick === 'lost' || pick === 'cancelled' || pick === 'reschedule_needed'

  return (
    <section className="card stack customer-status" data-testid="customer-status">
      <div className="between">
        <strong>Customer status</strong>
        {update ? <CustomerStatusChip job={job} /> : <span className="muted small">None</span>}
      </div>
      {update && whenLine(job) && <p className="small" data-testid="customer-status-detail">{whenLine(job)}</p>}
      {update && !dispatcher && update.quotedAmount != null && (
        <p className="small" data-testid="customer-status-amount">Quoted {money(update.quotedAmount)}</p>
      )}
      <button className="btn secondary" type="button" data-testid="update-status" onClick={() => { setOpen(true); setPick(null); setSaved('') }}>
        Update status
      </button>
      {saved && <p className="small" data-testid="customer-status-saved" role="status">{saved}</p>}
      {open && (
        <Sheet title="Update status" onClose={() => { setOpen(false); setPick(null) }}>
          <div className="stack" data-testid="customer-status-sheet">
            {!pick && (
              <>
                <label className="field">Customer status
                  <select
                    value=""
                    data-testid="customer-status-select"
                    onChange={(event) => { if (event.target.value) start(event.target.value as CustomerUpdateStatus) }}
                  >
                    <option value="">Choose…</option>
                    {CUSTOMER_UPDATE_STATUSES.map((status) => (
                      <option key={status} value={status}>{CUSTOMER_UPDATE_LABEL[status]}</option>
                    ))}
                  </select>
                </label>
                <div className="stack" data-testid="customer-status-options">
                  {CUSTOMER_UPDATE_STATUSES.map((status) => (
                    <button key={status} className="choice" type="button" data-testid={'customer-status-' + status} onClick={() => start(status)}>
                      <span>
                        <strong>{CUSTOMER_UPDATE_LABEL[status]}</strong>
                        <span className="muted"> · {CUSTOMER_UPDATE_HINT[status]}</span>
                      </span>
                    </button>
                  ))}
                </div>
                {update && (
                  <button className="btn ghost" type="button" data-testid="customer-status-clear" disabled={save.pending} onClick={() => void submit('cleared')}>
                    Clear customer status
                  </button>
                )}
              </>
            )}
            {pick && (
              <form
                className="stack"
                data-testid="customer-status-form"
                onSubmit={(event) => { event.preventDefault(); void submit(pick) }}
              >
                <strong>{CUSTOMER_UPDATE_LABEL[pick]}</strong>
                <p className="small muted">{CUSTOMER_UPDATE_HINT[pick]}. Nothing is sent to the customer.</p>
                {showDate && (
                  <div className="btn-row">
                    <label className="field">{pick === 'reschedule_needed' ? 'New date (if known)' : pick === 'call_back' ? 'Call back date' : 'Follow-up date'}
                      <input type="date" value={date} onChange={(event) => setDate(event.target.value)} data-testid="customer-status-date" />
                    </label>
                    <label className="field">Time
                      <input type="time" value={time} onChange={(event) => setTime(event.target.value)} data-testid="customer-status-time" />
                    </label>
                  </div>
                )}
                {pick === 'follow_up' && !dispatcher && (
                  <label className="field">Quoted amount (optional)
                    <input type="text" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="$" data-testid="customer-status-quoted" />
                  </label>
                )}
                {showReason && (
                  <label className="field">Reason{pick === 'reschedule_needed' ? ' (optional)' : ''}
                    <input type="text" value={reason} onChange={(event) => setReason(event.target.value)} data-testid="customer-status-reason" />
                  </label>
                )}
                <label className="field">Note (optional)
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} data-testid="customer-status-note" />
                </label>
                {pick === 'cancelled' && <p className="small" data-testid="customer-status-cancel-warning">This also marks the job Cancelled.</p>}
                <ActionError message={save.errorFor(job.id) ?? save.error} />
                <button className="btn" type="submit" disabled={save.pending} data-testid="customer-status-save">{save.pending ? 'Saving…' : 'Save'}</button>
                <button className="btn ghost" type="button" onClick={() => setPick(null)}>Back</button>
              </form>
            )}
          </div>
        </Sheet>
      )}
    </section>
  )
}

/** Follow up / Call back filter chips for the office jobs list. */
export function CustomerStatusFilter({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const options: [string, string][] = [['all', 'All statuses'], ['follow_up', 'Follow up'], ['call_back', 'Call back']]
  return (
    <div className="chips" data-testid="jobs-customer-status-filter">
      {options.map(([key, label]) => (
        <button key={key} type="button" className={value === key ? 'chip selected' : 'chip'} data-testid={'jobs-filter-' + key} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** Follow-ups list for owner, office and dispatcher: Follow up / Call back with a date, soonest first. */
export function FollowUpsPage() {
  usePage('Follow-ups')
  const { data } = useData()
  const { session } = useSession()
  const dispatcher = session?.role === 'dispatcher'
  const rows = data.jobs
    .filter((job) => job.customerUpdate && (job.customerUpdate.status === 'follow_up' || job.customerUpdate.status === 'call_back') && job.customerUpdate.date)
    .sort((a, b) => followUpSortKey(a.customerUpdate!).localeCompare(followUpSortKey(b.customerUpdate!)))
  const office = session?.role !== 'technician'
  return (
    <div className="stack" style={{ marginTop: 16 }} data-testid="follow-ups">
      <h1>Follow-ups</h1>
      <p className="muted small">Follow up and Call back with a date, soonest first.</p>
      {rows.length === 0 && <p className="muted" data-testid="follow-ups-empty">No follow-ups or call backs scheduled.</p>}
      {rows.map((job) => {
        const customer = data.customers.find((item) => item.id === job.customerId)
        const update = job.customerUpdate!
        const overdue = update.date < data.today
        return (
          <Link key={job.id} to={(office ? '/office/jobs/' : '/jobs/') + job.id} className="card stack job-open-card" data-testid={'follow-up-' + job.id}>
            <div className="between">
              <strong>{customer?.name ?? 'Customer'}</strong>
              <span className="job-card-title"><CustomerStatusChip job={job} /><JobDetailsCue /></span>
            </div>
            <p className="small">
              {formatDay(update.date)}{update.time ? ' · ' + clock(update.time) : ''}
              {overdue && <span className="chip badge" data-testid={'follow-up-overdue-' + job.id}> Overdue</span>}
            </p>
            {!dispatcher && update.quotedAmount != null && <p className="small">Quoted {money(update.quotedAmount)}</p>}
            {update.note && <p className="small muted">{update.note}</p>}
            {customer?.phone && <p className="small muted">{customer.phone}</p>}
          </Link>
        )
      })}
    </div>
  )
}
