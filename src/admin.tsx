import { useEffect, useState, type FormEvent } from 'react'
import { payModeLabel } from '../shared/payRules.ts'
import type { CatalogItem, PayMode, PayRuleChange, Tech, ZipMove } from '../shared/types.ts'
import { api, patch, post } from './api.ts'
import { useData } from './data.tsx'
import { useSession } from './session.tsx'
import { DecimalInput } from './numberField.tsx'
import { usePage } from './ui.tsx'

type AdminPayload = {
  techs: Tech[]
  catalog: CatalogItem[]
  payRuleLog: PayRuleChange[]
  zipMoves: ZipMove[]
  googleAllowlist: { id: string; email: string; role: string; techId: string | null; name: string; active: boolean }[]
}

export function AdminPage() {
  usePage('Admin')
  const { session } = useSession()
  const [data, setData] = useState<AdminPayload | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function load() {
    setData(await api<AdminPayload>('/api/pay-admin'))
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load admin.'))
  }, [])

  if (session?.role === 'technician') return <p className="pad">The office manages pay rules.</p>

  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1>Admin</h1>
      <p className="muted">Each technician has their own pay method. A change is logged with its effective date. Completed jobs keep the rule from the day they were done. Tips go 100% to the tech.</p>
      {error && <p className="error">{error}</p>}
      {message && <p>{message}</p>}
      {data?.techs.map((tech) => (
        <TechRule key={tech.id} tech={tech} catalog={data.catalog} onSaved={() => { setMessage(`${tech.name} saved.`); void load() }} onError={setError} />
      ))}
      <ZipRotation techs={data?.techs ?? []} moves={data?.zipMoves ?? []} onSaved={() => { setMessage('ZIP moved.'); void load() }} onError={setError} />
      <section className="card stack">
        <h2>Recent pay-rule changes</h2>
        {(data?.payRuleLog ?? []).length === 0 && <p className="muted">No pay-rule changes yet. Sample rates are still in place.</p>}
        {[...(data?.payRuleLog ?? [])].reverse().slice(0, 8).map((row) => (
          <p key={row.id}><strong>{row.effectiveDate}</strong> · {row.detail} <span className="muted">{row.actor}</span></p>
        ))}
      </section>
      {session?.role === 'owner' && <GoogleAllow techs={data?.techs ?? []} onSaved={() => void load()} />}
    </div>
  )
}

function TechRule({ tech, catalog, onSaved, onError }: { tech: Tech; catalog: CatalogItem[]; onSaved: () => void; onError: (message: string) => void }) {
  const { session } = useSession()
  const [displayName, setDisplayName] = useState(tech.name)
  const [homeAddress, setHomeAddress] = useState(tech.homeAddress ?? '')
  const [payMode, setPayMode] = useState<PayMode>(tech.payMode ?? 'percent')
  const [percent, setPercent] = useState(Math.round((tech.commissionRate ?? 0) * 100))
  const [zips, setZips] = useState((tech.areas ?? []).map((area) => area.value).join('\n'))
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10))
  const [flats, setFlats] = useState<Record<string, number>>(tech.flatByItem ?? {})

  async function save(event: FormEvent) {
    event.preventDefault()
    onError('')
    try {
      if (displayName.trim() && displayName.trim() !== tech.name) {
        await patch(`/api/techs/${tech.id}`, { name: displayName.trim() })
      }
      await patch(`/api/pay-admin/${tech.id}`, {
        payMode,
        commissionPercent: percent,
        tipsEnabled: true,
        tipSplit: 'tech',
        tipTechShare: 1,
        effectiveDate,
        flatByItem: flats,
        zips,
      })
      if (session?.role === 'owner' && homeAddress.trim() !== (tech.homeAddress ?? '')) {
        await patch(`/api/techs/${tech.id}/home`, { homeAddress: homeAddress.trim() })
      }
      onSaved()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save that pay rule.')
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void save(event)} data-testid={`admin-${tech.id}`}>
      <h2>{tech.name}</h2>
      <label className="field">Display name
        <input data-testid={`admin-name-${tech.id}`} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
      </label>
      <label className="field">Pay method
        <select value={payMode} onChange={(event) => setPayMode(event.target.value as PayMode)}>
          <option value="percent">Job total %</option>
          <option value="percent_after_materials">After parts %</option>
          <option value="flat">Flat per job type</option>
        </select>
      </label>
      <p className="small muted">{payModeLabel(payMode)}</p>
      {payMode !== 'flat' ? (
        <label className="field">Commission %
          <DecimalInput value={percent} onCommit={setPercent} />
        </label>
      ) : catalog.map((item) => (
        <label className="field" key={item.id}>{item.name} flat $
          <DecimalInput value={flats[item.id] ?? 0} onCommit={(next) => setFlats({ ...flats, [item.id]: next })} />
        </label>
      ))}
      <p className="muted">Tips go 100% to this technician. Tips are not part of the commission base, and the card fee is left out.</p>
      <label className="field">ZIP codes, one per line or pasted together
        <textarea value={zips} onChange={(event) => setZips(event.target.value)} rows={4} />
      </label>
      <p className="small muted">Current ZIPs: {(tech.areas ?? []).map((area) => area.value).join(', ') || 'none'}</p>
      <label className="field">Effective date
        <input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} />
      </label>
      {session?.role === 'owner' && (
        <label className="field">Home address
          <input data-testid={`admin-home-${tech.id}`} value={homeAddress} onChange={(event) => setHomeAddress(event.target.value)} placeholder="Looked up once and stored for routing" />
        </label>
      )}
      <button className="btn" type="submit">Save {tech.name}</button>
    </form>
  )
}

function ZipRotation({ techs, moves, onSaved, onError }: { techs: Tech[]; moves: ZipMove[]; onSaved: () => void; onError: (message: string) => void }) {
  const [zip, setZip] = useState('')
  const [toTechId, setToTechId] = useState(techs[0]?.id ?? '')
  const nameOf = (id: string | null) => techs.find((tech) => tech.id === id)?.name ?? 'unassigned'
  return (
    <form className="card stack" data-testid="zip-rotation" onSubmit={(event) => {
      event.preventDefault()
      onError('')
      void post('/api/service-areas/move', { zip, toTechId }).then(() => { setZip(''); onSaved() }).catch((err: unknown) => onError(err instanceof Error ? err.message : 'Could not move that ZIP.'))
    }}>
      <h2>Move a ZIP</h2>
      <p className="muted">A ZIP belongs to one technician. Moving it is the rotation, and the history stays here.</p>
      <label className="field">ZIP
        <input inputMode="numeric" value={zip} onChange={(event) => setZip(event.target.value)} />
      </label>
      <label className="field">Move to
        <select value={toTechId} onChange={(event) => setToTechId(event.target.value)}>
          {techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
        </select>
      </label>
      <button className="btn secondary" type="submit">Move ZIP</button>
      <h3>ZIP history</h3>
      {moves.length === 0 && <p className="muted">No ZIP moves yet.</p>}
      {[...moves].reverse().slice(0, 8).map((move) => (
        <p key={move.id}>{move.zip}: {nameOf(move.fromTechId)} → {nameOf(move.toTechId)} <span className="muted">{move.actor}</span></p>
      ))}
    </form>
  )
}

export function GoogleAllow({ techs, onSaved }: { techs: Tech[]; onSaved?: () => void }) {
  const { reload } = useData()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('technician')
  const [name, setName] = useState('')
  const [commission, setCommission] = useState('30')
  const [homeAddress, setHomeAddress] = useState('')
  const [techId, setTechId] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [json, setJson] = useState('')
  const [rows, setRows] = useState<{ id: string; email: string; role: string; name: string; active: boolean; locked?: boolean }[]>([])

  async function load() {
    const body = await api<{ users: typeof rows; note: string; allowedUsersJson: string }>('/api/auth/google/allowlist')
    setRows(body.users)
    setNote(body.note)
    setJson(body.allowedUsersJson)
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the allowed users.'))
  }, [])

  return (
    <form className="card stack" data-testid="allowed-users" onSubmit={(event) => {
      event.preventDefault()
      void post<{ note?: string; allowedUsersJson?: string }>('/api/auth/google/allowlist', {
        email,
        role,
        name,
        techId: role === 'technician' && techId ? techId : null,
        commissionPercent: role === 'technician' ? Number(commission) : undefined,
        homeAddress: role === 'technician' ? homeAddress : undefined,
      }).then((saved) => {
        setEmail('')
        setName('')
        setHomeAddress('')
        setNote(saved.note ?? '')
        setJson(saved.allowedUsersJson ?? '')
        onSaved?.()
        return reload().then(() => load())
      }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not add that Google account.'))
    }}>
      <h2>Allowed users</h2>
      <p className="muted">Add a Google email and a role. A technician needs a name. Commission starts at 30% and the home address is optional. The owner email comes from the server and cannot be removed. Naomi’s dispatcher email stays blank until it is known.</p>
      {rows.filter((row) => row.active).map((row) => (
        <div key={row.id} className="between">
          <span>{row.email} · {row.role}{row.name ? ` · ${row.name}` : ''}{row.locked ? ' · owner' : ''}</span>
          {!row.locked && (
            <button className="btn secondary" type="button" onClick={() => {
              void post<{ note?: string; allowedUsersJson?: string }>('/api/auth/google/allowlist/remove', { email: row.email }).then((saved) => {
                setNote(saved.note ?? '')
                setJson(saved.allowedUsersJson ?? '')
                return reload().then(() => load())
              }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not remove that Google account.'))
            }}>Remove</button>
          )}
        </div>
      ))}
      <input placeholder="Google email" value={email} autoCapitalize="none" onChange={(event) => setEmail(event.target.value)} />
      <select value={role} onChange={(event) => setRole(event.target.value)}>
        <option value="technician">Technician</option>
        <option value="dispatcher">Dispatcher</option>
        <option value="owner">Owner</option>
      </select>
      {role === 'technician' && (
        <>
          <input placeholder="Technician name" value={name} onChange={(event) => setName(event.target.value)} />
          <label className="field">Commission %
            <input value={commission} inputMode="decimal" onChange={(event) => setCommission(event.target.value)} />
          </label>
          <input placeholder="Home address (optional)" value={homeAddress} onChange={(event) => setHomeAddress(event.target.value)} />
          {techs.length > 0 && (
            <select value={techId} onChange={(event) => setTechId(event.target.value)}>
              <option value="">New technician</option>
              {techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
            </select>
          )}
        </>
      )}
      {role !== 'technician' && <input placeholder="Name" value={name} onChange={(event) => setName(event.target.value)} />}
      {error && <p className="error">{error}</p>}
      {note && <p className="small muted">{note}</p>}
      {json && <label className="field">ALLOWED_USERS<textarea readOnly value={json} rows={4} /></label>}
      <button className="btn secondary" type="submit">Add user</button>
    </form>
  )
}
