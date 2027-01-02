import { CompactJobMaps, CompactJobSummary } from './compactJob.tsx'
import { OpenJobRow } from './jobCardOpen.tsx'
import { useEffect, useState } from 'react'
import { formatDay, formatTime } from '../shared/format.ts'
import { techShortName } from '../shared/names.ts'
import { api, post } from './api.ts'
import { useData, useSave } from './data.tsx'
import { useSession } from './session.tsx'
import { ActionError, Sheet, usePage } from './ui.tsx'
import { CustomerEditCard } from './office.tsx'
import { Link } from 'react-router-dom'

const PAGE_SIZE = 50

type TechDrive = {
  techId: string
  name: string
  hint: string
}

type SearchJob = {
  id: string
  date: string
  start: string
  status: string
  code: string
  techId: string | null
  techName: string
  misterBrush: boolean
}

type SearchCustomer = {
  id: string
  name: string
  phone: string
  email: string
  address: string
  jobs: SearchJob[]
}

type CustomerPage = {
  results: SearchCustomer[]
  count: number
  offset: number
  limit: number
}

function customerUrl(query: string, offset: number) {
  const params = new URLSearchParams()
  if (query) params.set('q', query)
  params.set('offset', String(offset))
  params.set('limit', String(PAGE_SIZE))
  return `/api/office/customers?${params.toString()}`
}

export function CustomerSearch({ compact = false }: { compact?: boolean }) {
  const { session } = useSession()
  const { data, reload } = useData()
  const save = useSave()
  const listOnOpen = !compact
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchCustomer[]>([])
  const [count, setCount] = useState(0)
  const [openJob, setOpenJob] = useState('')
  const [drives, setDrives] = useState<TechDrive[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [searchError, setSearchError] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => {
    const needle = query.trim()
    if (!listOnOpen && !needle) {
      setResults([])
      setCount(0)
      setSearchError('')
      return
    }
    const timer = window.setTimeout(() => {
      void api<CustomerPage>(customerUrl(needle, 0))
        .then((body) => {
          setResults(body.results)
          setCount(body.count)
          setSearchError('')
        })
        .catch((err: unknown) => setSearchError(err instanceof Error ? err.message : 'Could not load customers.'))
    }, needle ? 120 : 0)
    return () => window.clearTimeout(timer)
  }, [query, listOnOpen])

  async function showMore() {
    const needle = query.trim()
    setLoadingMore(true)
    try {
      const body = await api<CustomerPage>(customerUrl(needle, results.length))
      setResults((current) => {
        const seen = new Set(current.map((customer) => customer.id))
        return [...current, ...body.results.filter((customer) => !seen.has(customer.id))]
      })
      setCount(body.count)
      setSearchError('')
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Could not load customers.')
    } finally {
      setLoadingMore(false)
    }
  }

  async function openAssign(jobId: string) {
    setOpenJob(jobId)
    setDrives([])
    try {
      const body = await api<{ techs: TechDrive[] }>(`/api/office/assign-hints?jobId=${encodeURIComponent(jobId)}`)
      setDrives(body.techs)
    } catch {
      setDrives([])
    }
  }

  async function assign(jobId: string, techId: string, customerName: string) {
    const tech = data.techs.find((entry) => entry.id === techId)
    const result = await save.run(() => save.patch(`/api/jobs/${jobId}`, { techId: techId || null }), jobId)
    if (!result) return
    setNotes((current) => ({ ...current, [jobId]: `${customerName} is now with ${tech ? techShortName(tech.name, 'Unassigned') : 'Unassigned'}.` }))
    setOpenJob('')
    const needle = query.trim()
    if (listOnOpen || needle) {
      const body = await api<CustomerPage>(customerUrl(needle, 0))
      setResults(body.results)
      setCount(body.count)
    }
    await reload()
  }

  const noun = count === 1 ? 'customer' : 'customers'

  return (
    <section className="stack" data-testid="customer-search">
      {!compact && <h1>Customers</h1>}
      <label className="field">Search customers
        <input
          data-testid="customer-search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name, phone, email, address, or EAS job code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      {searchError && <ActionError message={searchError} />}
      {listOnOpen && !searchError && <p className="muted" data-testid="customer-count">{count} {noun}, A to Z</p>}
      {(listOnOpen || query.trim()) && results.length === 0 && !searchError && <p className="muted">No matching customers.</p>}
      {results.map((customer) => (
        <article key={customer.id} className="card stack" data-testid={`customer-result-${customer.id}`}>
          <strong>{customer.name}</strong>
          <p className="muted">{customer.phone}{customer.email ? ` · ${customer.email}` : ''}</p>
          <p className="muted">{customer.address}</p>
          {session?.role === 'dispatcher' && <CustomerEditCard customerId={customer.id} />}
          {customer.jobs.length === 0 && <p className="muted">No jobs.</p>}
          {customer.jobs.map((job) => (
            <OpenJobRow key={job.id} to={(session?.role === "dispatcher" ? "/office/jobs/" : "/jobs/") + job.id} className="stack" data-testid={`customer-job-${job.id}`}>
              {data.jobs.some((item) => item.id === job.id) ? (
                data.jobs.filter((item) => item.id === job.id).map((item) => (
                  <div key={item.id} className="stack compact-job-content">
                    <CompactJobSummary job={item} to={(session?.role === 'dispatcher' ? '/office/jobs/' : '/jobs/') + item.id} showDate />
                    <CompactJobMaps job={item} />
                  </div>
                ))
              ) : (
                <>
                <div className="between">
                  <span>{formatDay(job.date, false)} · {formatTime(job.start)}</span>
                  <span>{job.techName}</span>
                </div>
                <p className="small muted">{job.code} · {job.status.replaceAll('_', ' ')}{job.misterBrush ? ' · Mister Brush' : ''}</p>
                {session?.role === 'dispatcher' && <Link className="small" to={`/office/jobs/${job.id}`} data-testid={`customer-open-job-${job.id}`}>Open job ›</Link>}
                </>
              )}
              {job.status !== 'completed' && job.status !== 'cancelled' && (
              <button
                className="btn secondary"
                type="button"
                data-testid={`assign-open-${job.id}`}
                onClick={() => void openAssign(job.id)}
              >
                {job.techId ? 'Reassign' : 'Assign'}
              </button>
              )}
              {openJob === job.id && (
                <Sheet title="Assign technician" onClose={() => setOpenJob('')}>
                  <div className="stack" data-testid={`assign-picker-${job.id}`}>
                    <button className="choice" type="button" onClick={() => void assign(job.id, '', customer.name)}>Unassigned</button>
                    {data.techs.filter((tech) => tech.active).map((tech) => {
                      const drive = drives.find((entry) => entry.techId === tech.id)
                      return (
                        <button
                          key={tech.id}
                          className="choice"
                          type="button"
                          data-testid={`assign-tech-${job.id}-${tech.id}`}
                          onClick={() => void assign(job.id, tech.id, customer.name)}
                        >
                          <span className="dot" style={{ background: tech.color }} />
                          <span>
                            <strong>{tech.name}</strong>
                            {drive?.hint ? <span className="muted"> · {drive.hint} from home</span> : null}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </Sheet>
              )}
              {notes[job.id] && <p data-testid={`assign-note-${job.id}`}>{notes[job.id]}</p>}
              <ActionError message={save.errorFor(job.id)} />
            </OpenJobRow>
          ))}
        </article>
      ))}
      {results.length < count && (
        <button className="btn secondary" type="button" data-testid="customer-show-more" disabled={loadingMore} onClick={() => void showMore()}>
          {loadingMore ? 'Loading…' : `Show more (${results.length} of ${count})`}
        </button>
      )}
    </section>
  )
}

type HistoryImport = {
  mode: string
  created: number
  updated: number
  cancelled: number
  paid: number
  unknown: number
  invoicesReadable: boolean
  customers: number
}

type CrmSync = {
  mode: string
  created: number
  updated: number
  cancelled?: number
}

function CrmSyncNow() {
  const { session } = useSession()
  const { reload } = useData()
  const save = useSave()
  const [result, setResult] = useState<CrmSync | null>(null)
  if (session?.role !== 'owner' && session?.role !== 'office') return null
  return (
    <section className="card stack" data-testid="crm-sync">
      <h2>Sync CRM now</h2>
      <p className="muted">Pulls HighLevel appointments from last week through the next 8 weeks. Safe to run again. Existing jobs are not duplicated, and office assignments stay.</p>
      <button
        className="btn"
        type="button"
        data-testid="sync-crm-now"
        disabled={save.pending}
        onClick={() => {
          void save.run(() => post<CrmSync>('/api/office/crm-sync'), 'crm-sync').then(async (body) => {
            if (!body) return
            setResult(body)
            await reload()
          })
        }}
      >
        Sync CRM now
      </button>
      <ActionError message={save.errorFor('crm-sync')} />
      {result && (
        <p data-testid="crm-sync-counts">
          {result.mode === 'off'
            ? 'HighLevel is not connected.'
            : `${result.created} new jobs, ${result.updated} updated, ${result.cancelled ?? 0} cancelled.`}
        </p>
      )}
    </section>
  )
}

function CrmHistoryImport() {
  const { session } = useSession()
  const { reload } = useData()
  const save = useSave()
  const [result, setResult] = useState<HistoryImport | null>(null)
  if (session?.role !== 'owner' && session?.role !== 'office') return null
  return (
    <section className="card stack" data-testid="crm-history">
      <h2>CRM history</h2>
      <p className="muted">Pulls every past appointment from the six allowed calendars, starting January 1, 2026. Safe to run again. Existing jobs are not duplicated.</p>
      <button
        className="btn"
        type="button"
        data-testid="import-crm-history"
        disabled={save.pending}
        onClick={() => {
          void save.run(() => post<HistoryImport>('/api/office/crm-history'), 'crm-history').then(async (body) => {
            if (!body) return
            setResult(body)
            await reload()
          })
        }}
      >
        Import CRM history
      </button>
      <ActionError message={save.errorFor('crm-history')} />
      {result && (
        <p data-testid="crm-history-counts">
          {result.mode === 'off'
            ? 'HighLevel is not connected.'
            : `${result.created} new jobs, ${result.updated} already in the app, ${result.customers} new customers, ${result.cancelled} cancelled, ${result.paid} marked paid from invoices, ${result.unknown} payment unknown (imported).${result.invoicesReadable ? '' : ' Invoices could not be read with this token.'}`}
        </p>
      )}
    </section>
  )
}

export function CustomersPage() {
  usePage('Customers')
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <CrmSyncNow />
      <CrmHistoryImport />
      <CustomerSearch />
    </div>
  )
}
