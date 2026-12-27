import { useEffect, useState } from 'react'
import { formatDay, formatTime } from '../shared/format.ts'
import { api } from './api.ts'
import { useData, useSave } from './data.tsx'
import { ActionError, Sheet, usePage } from './ui.tsx'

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
  techDrives?: TechDrive[]
}

type SearchCustomer = {
  id: string
  name: string
  phone: string
  email: string
  address: string
  jobs: SearchJob[]
}

export function CustomerSearch({ compact = false }: { compact?: boolean }) {
  const { data, reload } = useData()
  const save = useSave()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchCustomer[]>([])
  const [openJob, setOpenJob] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [searchError, setSearchError] = useState('')

  useEffect(() => {
    const needle = query.trim()
    if (!needle) {
      setResults([])
      setSearchError('')
      return
    }
    const timer = window.setTimeout(() => {
      void api<{ results: SearchCustomer[] }>(`/api/office/customers?q=${encodeURIComponent(needle)}`)
        .then((body) => {
          setResults(body.results)
          setSearchError('')
        })
        .catch((err: unknown) => setSearchError(err instanceof Error ? err.message : 'Could not search.'))
    }, 120)
    return () => window.clearTimeout(timer)
  }, [query])

  async function assign(jobId: string, techId: string, customerName: string) {
    const tech = data.techs.find((entry) => entry.id === techId)
    const result = await save.run(() => save.patch(`/api/jobs/${jobId}`, { techId: techId || null }), jobId)
    if (!result) return
    setNotes((current) => ({ ...current, [jobId]: `${customerName} is now with ${tech?.name.split(' ')[0] ?? 'Unassigned'}.` }))
    setOpenJob('')
    const needle = query.trim()
    if (needle) {
      const body = await api<{ results: SearchCustomer[] }>(`/api/office/customers?q=${encodeURIComponent(needle)}`)
      setResults(body.results)
    }
    await reload()
  }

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
      {query.trim() && results.length === 0 && !searchError && <p className="muted">No matching customers.</p>}
      {results.map((customer) => (
        <article key={customer.id} className="card stack" data-testid={`customer-result-${customer.id}`}>
          <strong>{customer.name}</strong>
          <p className="muted">{customer.phone}{customer.email ? ` · ${customer.email}` : ''}</p>
          <p className="muted">{customer.address}</p>
          {customer.jobs.length === 0 && <p className="muted">No open jobs.</p>}
          {customer.jobs.map((job) => (
            <div key={job.id} className="stack" data-testid={`customer-job-${job.id}`}>
              <div className="between">
                <span>{formatDay(job.date, false)} · {formatTime(job.start)}</span>
                <span>{job.techName}</span>
              </div>
              <p className="small muted">{job.code}{job.misterBrush ? ' · Mister Brush' : ''}</p>
              <button
                className="btn secondary"
                type="button"
                data-testid={`assign-open-${job.id}`}
                onClick={() => setOpenJob(openJob === job.id ? '' : job.id)}
              >
                {job.techId ? 'Reassign' : 'Assign'}
              </button>
              {openJob === job.id && (
                <Sheet title="Assign technician" onClose={() => setOpenJob('')}>
                  <div className="stack" data-testid={`assign-picker-${job.id}`}>
                    <button className="choice" type="button" onClick={() => void assign(job.id, '', customer.name)}>Unassigned</button>
                    {data.techs.filter((tech) => tech.active).map((tech) => {
                      const drive = job.techDrives?.find((entry) => entry.techId === tech.id)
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
            </div>
          ))}
        </article>
      ))}
    </section>
  )
}

export function CustomersPage() {
  usePage('Customers')
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <CustomerSearch />
    </div>
  )
}
