import { useEffect, useState, type FormEvent } from 'react'
import { nyDateISO } from '../shared/format.ts'
import { payModeLabel } from '../shared/payRules.ts'
import type { CatalogItem, PayMode, PayRuleChange, Tech, ZipMove } from '../shared/types.ts'
import { api, patch, post } from './api.ts'
import { useData } from './data.tsx'
import { useSession } from './session.tsx'
import { DecimalInput } from './numberField.tsx'
import { GrowTextarea } from './growText.tsx'
import { ActionError, usePage } from './ui.tsx'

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
      {session?.role === 'owner' && <GoogleAllow techs={data?.techs ?? []} onSaved={() => void load()} />}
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
    </div>
  )
}

function TechRule({ tech, catalog, onSaved, onError }: { tech: Tech; catalog: CatalogItem[]; onSaved: () => void; onError: (message: string) => void }) {
  const { session } = useSession()
  const [displayName, setDisplayName] = useState(tech.name)
  const [homeAddress, setHomeAddress] = useState(tech.homeAddress ?? '')
  const [payMode, setPayMode] = useState<PayMode>(tech.payMode ?? 'percent')
  const [percentText, setPercentText] = useState(String(Math.round((tech.commissionRate ?? 0) * 100)))
  const [zips, setZips] = useState((tech.areas ?? []).map((area) => area.value).join('\n'))
  const [effectiveDate, setEffectiveDate] = useState(nyDateISO())
  const [flats, setFlats] = useState<Record<string, number>>(tech.flatByItem ?? {})
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [cardError, setCardError] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    onError('')
    setCardError(null)
    setSaved(false)
    const percent = Number(percentText.trim())
    if (payMode !== 'flat' && (percentText.trim() === '' || !Number.isFinite(percent) || percent < 0 || percent > 100)) {
      setCardError('Commission needs to be between 0% and 100%.')
      return
    }
    setSaving(true)
    try {
      if (displayName.trim() && displayName.trim() !== tech.name) {
        await patch(`/api/techs/${tech.id}`, { name: displayName.trim() })
      }
      await patch(`/api/pay-admin/${tech.id}`, {
        payMode,
        commissionPercent: payMode === 'flat' ? Math.round((tech.commissionRate ?? 0) * 100) : percent,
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
      setSaved(true)
      onSaved()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save that pay rule.'
      setCardError(msg)
      onError(msg)
    } finally {
      setSaving(false)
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
          <input inputMode="decimal" value={percentText} onChange={(event) => { setPercentText(event.target.value); setSaved(false) }} />
        </label>
      ) : catalog.map((item) => (
        <label className="field" key={item.id}>{item.name} flat $
          <DecimalInput value={flats[item.id] ?? 0} onCommit={(next) => setFlats({ ...flats, [item.id]: next })} />
        </label>
      ))}
      <p className="muted">Tips go 100% to this technician. Tips are not part of the commission base, and the card fee is left out.</p>
      <label className="field">ZIP codes, one per line or pasted together
        <GrowTextarea value={zips} onChange={(event) => setZips(event.target.value)} />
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
      <ActionError message={cardError} />
      <div className="between">
        <button className="btn inline" type="submit" disabled={saving}>{saving ? 'Saving…' : `Save ${tech.name}`}</button>
        {saved && <span className="chip">Saved</span>}
      </div>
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

type AllowRow = { id: string; email: string; role: string; name: string; active: boolean; locked?: boolean; techId?: string | null }
type TechMatch = { id: string; name: string; active: boolean; jobs: number }

function GoogleAllowContent({ techs, onSaved }: { techs: Tech[]; onSaved?: () => void }) {
  const { data, reload } = useData()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('technician')
  const [name, setName] = useState('')
  const [commission, setCommission] = useState('30')
  const [homeAddress, setHomeAddress] = useState('')
  const [techId, setTechId] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [json, setJson] = useState('')
  const [toast, setToast] = useState('')
  const [rows, setRows] = useState<AllowRow[]>([])
  const [busyEmail, setBusyEmail] = useState('')
  const [adding, setAdding] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [matches, setMatches] = useState<TechMatch[]>([])
  const [mergeFrom, setMergeFrom] = useState('')
  const [mergeTo, setMergeTo] = useState('')
  const [techBusy, setTechBusy] = useState('')
  const [phone, setPhone] = useState('')
  const [editing, setEditing] = useState('')
  const [errorArea, setErrorArea] = useState<'add' | 'list' | 'records'>('add')

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast((current) => current === message ? '' : current), 2400)
  }

  async function load() {
    const body = await api<{ users: AllowRow[]; note: string; allowedUsersJson: string }>('/api/auth/google/allowlist')
    setRows(body.users)
    setNote(body.note)
    setJson(body.allowedUsersJson)
  }

  useEffect(() => {
    load().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the allowed users.'))
  }, [])

  async function addUser(extra: { reuseTechId?: string; createNew?: boolean } = {}) {
    if (adding) return
    setErrorArea('add')
    setAdding(true)
    setError('')
    try {
      const saved = await post<{ note?: string; allowedUsersJson?: string }>('/api/auth/google/allowlist', {
        email,
        role,
        name,
        phone: phone.trim() || undefined,
        techId: role === 'technician' && techId ? techId : null,
        reuseTechId: extra.reuseTechId,
        createNew: extra.createNew === true,
        commissionPercent: role === 'technician' ? Number(commission) : undefined,
        homeAddress: role === 'technician' ? homeAddress : undefined,
      })
      setEmail('')
      setName('')
      setHomeAddress('')
      setPhone('')
      setCommission('30')
      setTechId('')
      setMatches([])
      setNote(saved.note ?? '')
      setJson(saved.allowedUsersJson ?? '')
      showToast('User saved.')
      onSaved?.()
      await reload().then(() => load())
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not add that Google account.'
      setError(message)
      if (role === 'technician' && !extra.reuseTechId && !extra.createNew) {
        const found = await api<{ matches: TechMatch[] }>(`/api/auth/google/allowlist/matches?email=${encodeURIComponent(email)}&name=${encodeURIComponent(name)}`).catch(() => ({ matches: [] }))
        setMatches(found.matches)
      }
    } finally {
      setAdding(false)
    }
  }

  async function removeUser(row: AllowRow) {
    if (busyEmail) return
    setErrorArea('list')
    if (!window.confirm(`Remove ${row.email} from allowed users? They will be signed out.`)) return
    setBusyEmail(row.email)
    setError('')
    setRows((current) => current.filter((item) => item.email !== row.email))
    try {
      const saved = await post<{ note?: string; allowedUsersJson?: string }>('/api/auth/google/allowlist/remove', { email: row.email })
      setNote(saved.note ?? '')
      setJson(saved.allowedUsersJson ?? '')
      showToast(`${row.email} removed.`)
      await reload().then(() => load())
    } catch (err) {
      setRows((current) => current.some((item) => item.email === row.email) ? current : [...current, row])
      setError(err instanceof Error ? err.message : 'Could not remove that Google account.')
    } finally {
      setBusyEmail('')
    }
  }

  async function saveEmail(row: AllowRow) {
    setErrorArea('list')
    const next = (edits[row.email] ?? row.email).trim().toLowerCase()
    if (!next || next === row.email || busyEmail) return
    setBusyEmail(row.email)
    setError('')
    try {
      await post('/api/auth/google/allowlist/email', { from: row.email, to: next })
      showToast('Email updated.')
      setEditing('')
      setEdits((current) => {
        const copy = { ...current }
        delete copy[row.email]
        return copy
      })
      await reload().then(() => load())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change that email.')
    } finally {
      setBusyEmail('')
    }
  }

  const roster = data?.techs ?? techs
  const unused = roster.filter((tech) => !tech.active || !(data?.jobs ?? []).some((job) => job.techId === tech.id))


  const listed = rows.filter((row) => row.active || row.locked)
  const roleLabel = (value: string) => value === 'technician' ? 'Technician' : value === 'dispatcher' ? 'Dispatcher' : value === 'owner' ? 'Office/Owner' : value === 'office' ? 'Office' : value

  return (
    <div className="stack users-sections" data-testid="allowed-users">
      <form className="card stack users-add" data-testid="add-user-card" aria-labelledby="add-user-heading" onSubmit={(event) => {
        event.preventDefault()
        void addUser()
      }}>
        <div>
          <h2 id="add-user-heading">Add a new user</h2>
          <p className="muted users-hint">They sign in with this Google email.</p>
        </div>
        <div className="users-grid">
          <label className="field">{role === 'technician' ? 'Technician name' : 'Name'}
            <input name="name" value={name} autoComplete="off" placeholder="Full name" onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">Google email
            <input name="email" type="email" inputMode="email" required value={email} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="name@example.com" onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="field">Role
            <select name="role" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="technician">Technician</option>
              <option value="dispatcher">Dispatcher</option>
              <option value="owner">Office/Owner</option>
            </select>
          </label>
          <label className="field">Phone (optional)
            <input name="phone" type="tel" inputMode="tel" autoComplete="off" maxLength={40} value={phone} placeholder="(404) 555-0123" onChange={(event) => setPhone(event.target.value)} />
          </label>
          {role === 'technician' && (
            <>
              <label className="field">Commission %
                <input name="commission" value={commission} inputMode="decimal" onChange={(event) => setCommission(event.target.value)} />
              </label>
              <label className="field">Home address (optional)
                <input name="homeAddress" value={homeAddress} autoComplete="off" onChange={(event) => setHomeAddress(event.target.value)} />
              </label>
              {roster.length > 0 && (
                <label className="field users-wide">Technician record
                  <select name="techId" value={techId} onChange={(event) => setTechId(event.target.value)}>
                    <option value="">New technician</option>
                    {roster.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}{tech.active ? '' : ' (archived)'}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
        {matches.length > 0 && (
          <div className="stack" data-testid="reuse-tech">
            <p>That email or name matches a technician already on file. Reuse that record?</p>
            {matches.map((match) => (
              <button key={match.id} className="btn secondary" type="button" disabled={adding} onClick={() => void addUser({ reuseTechId: match.id })}>
                Reuse {match.name}{match.active ? '' : ' (archived)'} · {match.jobs} jobs
              </button>
            ))}
            <button className="btn secondary" type="button" disabled={adding} onClick={() => void addUser({ createNew: true })}>Create a new technician</button>
          </div>
        )}
        {error && errorArea === 'add' && <p className="error" role="alert">{error}</p>}
        <button className="btn users-add-button" type="submit" disabled={adding}>{adding ? 'Adding…' : 'Add user'}</button>
      </form>

      <section className="card stack users-list" data-testid="users-with-access" aria-labelledby="users-with-access-heading">
        <div>
          <h2 id="users-with-access-heading">Users with access</h2>
          <p className="muted users-hint">These people can sign in with Google.</p>
        </div>
        {error && errorArea === 'list' && <p className="error" role="alert">{error}</p>}
        {listed.length === 0 && <p className="muted">No users to show.</p>}
        {listed.map((row) => (
          <article key={row.id} className="allow-row users-row" data-testid={'allow-' + row.email}>
            <div className="users-identity">
              <strong>{row.name || row.email}</strong>
              <span className="users-email">{row.email}</span>
              <div className="users-badges">
                <span className={'users-badge users-role-' + row.role}>{roleLabel(row.role)}</span>
                <span className={'users-badge ' + (row.active ? 'users-active' : 'users-inactive')}>{row.active ? 'Active' : 'Removed'}</span>
                {row.locked && <span className="small muted">Primary owner</span>}
              </div>
            </div>
            {!row.locked && (
              <div className="users-actions">
                <button className="btn secondary" type="button" disabled={busyEmail === row.email} aria-expanded={editing === row.email} aria-label={'Edit ' + row.email} onClick={() => {
                  setEditing(editing === row.email ? '' : row.email)
                  setEdits((current) => {
                    const copy = { ...current }
                    delete copy[row.email]
                    return copy
                  })
                }}>{editing === row.email ? 'Close edit' : 'Edit'}</button>
                {row.active && (
                  <button className="btn danger" type="button" data-testid={'remove-' + row.email} aria-label={'Remove ' + row.email} disabled={busyEmail === row.email} onClick={() => void removeUser(row)}>
                    {busyEmail === row.email ? 'Removing…' : 'Remove'}
                  </button>
                )}
              </div>
            )}
            {!row.locked && editing === row.email && (
              <div className="users-edit">
                <label className="field">Google email
                  <input
                    aria-label={'Email for ' + row.email}
                    type="email"
                    inputMode="email"
                    value={edits[row.email] ?? row.email}
                    autoCapitalize="none"
                    disabled={busyEmail === row.email}
                    onChange={(event) => setEdits((current) => ({ ...current, [row.email]: event.target.value }))}
                  />
                </label>
                <div className="users-actions">
                  <button className="btn secondary" type="button" disabled={busyEmail === row.email} onClick={() => {
                    setEditing('')
                    setEdits((current) => {
                      const copy = { ...current }
                      delete copy[row.email]
                      return copy
                    })
                  }}>Cancel</button>
                  <button className="btn" type="button" disabled={busyEmail === row.email || (edits[row.email] ?? row.email).trim().toLowerCase() === row.email} onClick={() => void saveEmail(row)}>
                    {busyEmail === row.email ? 'Saving…' : 'Save email'}
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
      </section>

      <details className="card users-extra" data-testid="technician-records">
        <summary>Technician records</summary>
        <div className="stack">
      <p className="muted">Archive an unused duplicate, or merge it into the record to keep. Merging moves its jobs. A technician with no jobs and no payouts can be deleted.</p>
      {roster.map((tech) => {
        const jobs = (data?.jobs ?? []).filter((job) => job.techId === tech.id).length
        const payouts = (data?.payouts ?? []).filter((row) => row.techId === tech.id).length
          + (data?.payoutWeeks ?? []).filter((row) => row.techId === tech.id).length
          + (data?.cashHandoffs ?? []).filter((row) => row.techId === tech.id).length
        const estimates = (data?.estimates ?? []).filter((row) => row.techId === tech.id).length
        const timeEntries = (data?.timeEntries ?? []).filter((row) => row.techId === tech.id).length
        const linked = rows.some((row) => row.active && row.techId === tech.id)
        const canDelete = tech.id !== 'tech_crowder' && jobs === 0 && payouts === 0 && estimates === 0 && timeEntries === 0 && !linked
        return (
          <div key={tech.id} className="between">
            <span>{tech.name} · {jobs} jobs{tech.active ? '' : ' · archived'}</span>
            <span className="chips">
            {tech.active && jobs === 0 && (
              <button className="btn secondary" type="button" disabled={techBusy === tech.id} onClick={() => {
                if (techBusy) return
                setErrorArea('records')
              setTechBusy(tech.id)
                void post(`/api/techs/${tech.id}/archive`).then(async () => {
                  showToast(`${tech.name} archived.`)
                  await reload().then(() => load())
                }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not archive that technician.')).finally(() => setTechBusy(''))
              }}>{techBusy === tech.id ? 'Archiving…' : 'Archive'}</button>
            )}
            {canDelete && (
              <button className="btn secondary" type="button" data-testid={`delete-tech-${tech.id}`} disabled={techBusy === tech.id} onClick={() => {
                if (techBusy) return
                if (!window.confirm(`Delete ${tech.name}? This technician has no jobs and no payouts.`)) return
                setErrorArea('records')
              setTechBusy(tech.id)
                void post(`/api/techs/${tech.id}/delete`).then(async () => {
                  showToast(`${tech.name} deleted.`)
                  await reload().then(() => load())
                }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not delete that technician.')).finally(() => setTechBusy(''))
              }}>{techBusy === tech.id ? 'Deleting…' : 'Delete'}</button>
            )}
            </span>
          </div>
        )
      })}
      {unused.length > 0 && (
        <div className="stack">
          <label className="field">Duplicate to merge
            <select value={mergeFrom} onChange={(event) => setMergeFrom(event.target.value)}>
              <option value="">Choose</option>
              {roster.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
            </select>
          </label>
          <label className="field">Keep this technician
            <select value={mergeTo} onChange={(event) => setMergeTo(event.target.value)}>
              <option value="">Choose</option>
              {roster.filter((tech) => tech.active).map((tech) => <option key={tech.id} value={tech.id}>{tech.name}</option>)}
            </select>
          </label>
          <button className="btn secondary" type="button" disabled={!mergeFrom || !mergeTo || Boolean(techBusy)} onClick={() => {
            if (techBusy) return
            setErrorArea('records')
            setTechBusy('merge')
            void post<{ moved: number }>('/api/techs/merge', { fromTechId: mergeFrom, toTechId: mergeTo }).then(async (saved) => {
              showToast(`Merged and moved ${saved.moved} jobs.`)
              setMergeFrom('')
              setMergeTo('')
              await reload().then(() => load())
            }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not merge those technicians.')).finally(() => setTechBusy(''))
          }}>{techBusy === 'merge' ? 'Merging…' : 'Merge technicians'}</button>
        </div>
      )}
          {error && errorArea === 'records' && <p className="error" role="alert">{error}</p>}
        </div>
      </details>
      {(note || json) && (
        <details className="card users-extra">
          <summary>Backup of allowed users</summary>
          <div className="stack">
            {note && <p className="small muted">{note}</p>}
            {json && <label className="field">ALLOWED_USERS<textarea readOnly value={json} rows={4} /></label>}
          </div>
        </details>
      )}
      {toast && <div className="toast" role="status" data-testid="allow-toast">{toast}</div>}
    </div>
  )
}

export function GoogleAllow(props: { techs: Tech[]; onSaved?: () => void }) {
  const { session } = useSession()
  if (session?.role !== 'owner') return null
  return <GoogleAllowContent {...props} />
}
