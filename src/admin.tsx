import { useEffect, useState, type FormEvent } from 'react'
import { payModeLabel } from '../shared/payRules.ts'
import type { CatalogItem, PayMode, PayRuleChange, Tech, ZipMove } from '../shared/types.ts'
import { api, patch, post } from './api.ts'
import { useSession } from './session.tsx'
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
      <GoogleAllow techs={data?.techs ?? []} rows={data?.googleAllowlist ?? []} onSaved={() => void load()} />
    </div>
  )
}

function TechRule({ tech, catalog, onSaved, onError }: { tech: Tech; catalog: CatalogItem[]; onSaved: () => void; onError: (message: string) => void }) {
  const [payMode, setPayMode] = useState<PayMode>(tech.payMode ?? 'percent')
  const [percent, setPercent] = useState(Math.round((tech.commissionRate ?? 0) * 100))
  const [zips, setZips] = useState((tech.areas ?? []).map((area) => area.value).join('\n'))
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10))
  const [flats, setFlats] = useState<Record<string, number>>(tech.flatByItem ?? {})

  async function save(event: FormEvent) {
    event.preventDefault()
    onError('')
    try {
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
      onSaved()
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save that pay rule.')
    }
  }

  return (
    <form className="card stack" onSubmit={(event) => void save(event)} data-testid={`admin-${tech.id}`}>
      <h2>{tech.name}</h2>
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
          <input inputMode="decimal" value={percent} onChange={(event) => setPercent(Number(event.target.value))} />
        </label>
      ) : catalog.map((item) => (
        <label className="field" key={item.id}>{item.name} flat $
          <input inputMode="decimal" value={flats[item.id] ?? 0} onChange={(event) => setFlats({ ...flats, [item.id]: Number(event.target.value) })} />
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

function GoogleAllow({ techs, rows, onSaved }: { techs: Tech[]; rows: AdminPayload['googleAllowlist']; onSaved: () => void }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('technician')
  const [techId, setTechId] = useState(techs[0]?.id ?? '')
  const [error, setError] = useState('')
  return (
    <form className="card stack" onSubmit={(event) => {
      event.preventDefault()
      void post('/api/auth/google/allowlist', { email, role, techId: role === 'technician' ? techId : null }).then(() => { setEmail(''); onSaved() }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not add that Google account.'))
    }}>
      <h2>Google accounts</h2>
      <p className="muted">Only a Google account added here can sign in, and only after Google sign-in is turned on. The sample demo does not use this list.</p>
      {rows.map((row) => <p key={row.id}>{row.email} · {row.role}{row.active ? '' : ' · off'}</p>)}
      <input placeholder="Google email" value={email} onChange={(event) => setEmail(event.target.value)} />
      <select value={role} onChange={(event) => setRole(event.target.value)}>
        <option value="technician">Technician</option>
        <option value="office">Office</option>
        <option value="owner">Owner</option>
      </select>
      {role === 'technician' && (
        <select value={techId} onChange={(event) => setTechId(event.target.value)}>
          {techs.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
        </select>
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn secondary" type="submit">Add Google account</button>
    </form>
  )
}
