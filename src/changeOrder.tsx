import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { UPSELL_IDS } from '../shared/changeOrders.ts'
import { money } from '../shared/format.ts'
import type { CatalogItem, ChangeOrder } from '../shared/types.ts'
import { api } from './api.ts'
import { useData, useSave } from './data.tsx'
import { SignaturePad } from './signPad.tsx'
import { Logo, usePage } from './ui.tsx'

type DraftLine = {
  id: string
  catalogId: string | null
  name: string
  description: string
  quantity: number
  price: number
}

function newId() {
  return `line_${Math.random().toString(16).slice(2, 10)}`
}

export function JobItemsPage() {
  usePage('Add or edit items', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  const pending = (data.changeOrders ?? []).find((order) => order.jobId === id && order.status === 'pending')
  const signed = Boolean(job && ((job.paySignedAt && job.paySignName) || data.estimates.some((estimate) => estimate.status === 'signed' && (estimate.jobId === job.id || estimate.customerId === job.customerId))))
  const [lines, setLines] = useState<DraftLine[]>([])
  const [customName, setCustomName] = useState('')
  const [customPrice, setCustomPrice] = useState('')
  const [customQty, setCustomQty] = useState('1')
  const [customDescription, setCustomDescription] = useState('')
  const [bookOpen, setBookOpen] = useState(false)

  useEffect(() => {
    if (!job) return
    const source = pending?.lines ?? job.lines
    setLines(source.map((line) => ({
      id: line.id,
      catalogId: line.catalogId,
      name: line.name,
      description: line.description ?? '',
      quantity: line.quantity || 1,
      price: line.price,
    })))
  }, [job, pending])

  if (!job) return <div className="pad">Job not found.</div>

  const upsells = UPSELL_IDS.map((catalogId) => data.catalog.find((item) => item.id === catalogId && item.active)).filter((item): item is CatalogItem => Boolean(item))
  const total = lines.reduce((sum, line) => sum + line.price, 0)

  function addCatalog(item: CatalogItem) {
    setLines((current) => [...current, {
      id: newId(),
      catalogId: item.id,
      name: item.name,
      description: item.description,
      quantity: 1,
      price: item.price,
    }])
  }

  async function persist(next: DraftLine[]) {
    const result = await save.run(() => save.post<{ mode: string; changeOrder: ChangeOrder | null }>(`/api/jobs/${job!.id}/items`, { lines: next }))
    if (result?.changeOrder) navigate(`/jobs/${job!.id}/change-order`)
    else if (result) navigate(`/jobs/${job!.id}`)
  }

  return (
    <div className="pad stack" data-testid="job-items">
      <h2>Add or edit items</h2>
      <p className="small muted">{signed ? 'This estimate is signed. Saving creates a change order for the customer to sign.' : 'Before signing, these edits change the estimate.'}</p>
      <section className="stack" data-testid="upsell-row">
        <strong>Add-ons you might offer</strong>
        <div className="upsell-row">
          {upsells.map((item) => (
            <button key={item.id} className="btn secondary" type="button" data-testid={`upsell-${item.id}`} onClick={() => addCatalog(item)}>
              {item.name} · {money(item.price)}
            </button>
          ))}
        </div>
      </section>
      <button className="btn secondary" type="button" data-testid="open-price-book" onClick={() => setBookOpen((open) => !open)}>
        {bookOpen ? 'Hide price book' : 'Price book'}
      </button>
      {bookOpen && (
        <div className="stack" data-testid="price-book">
          {data.catalog.filter((item) => item.active).map((item) => (
            <button key={item.id} className="btn secondary" type="button" onClick={() => addCatalog(item)}>
              {item.name} · {money(item.price)}
            </button>
          ))}
        </div>
      )}
      {lines.map((line, index) => (
        <section className="card stack" key={line.id}>
          <strong>{line.name}</strong>
          <label className="field">Description
            <input value={line.description} onChange={(event) => setLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, description: event.target.value } : row))} />
          </label>
          <div className="row">
            <label className="field">Qty
              <input inputMode="decimal" value={String(line.quantity)} onChange={(event) => setLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: Number(event.target.value) || 1 } : row))} />
            </label>
            <label className="field">Price
              <input inputMode="decimal" value={String(line.price)} onChange={(event) => setLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, price: Number(event.target.value) || 0 } : row))} />
            </label>
          </div>
          <button className="btn ghost" type="button" onClick={() => setLines((current) => current.filter((row) => row.id !== line.id))}>Remove</button>
        </section>
      ))}
      <form className="card stack" onSubmit={(event) => {
        event.preventDefault()
        if (!customName || !customPrice) return
        setLines((current) => [...current, {
          id: newId(),
          catalogId: null,
          name: customName,
          description: customDescription,
          quantity: Number(customQty) || 1,
          price: Number(customPrice),
        }])
        setCustomName('')
        setCustomPrice('')
        setCustomQty('1')
        setCustomDescription('')
      }}>
        <strong>Custom line</strong>
        <input placeholder="Description" value={customName} onChange={(event) => setCustomName(event.target.value)} />
        <input placeholder="Details" value={customDescription} onChange={(event) => setCustomDescription(event.target.value)} />
        <div className="row">
          <input placeholder="Qty" inputMode="decimal" value={customQty} onChange={(event) => setCustomQty(event.target.value)} />
          <input placeholder="Price" inputMode="decimal" value={customPrice} onChange={(event) => setCustomPrice(event.target.value)} />
        </div>
        <button className="btn secondary" type="submit">Add custom line</button>
      </form>
      <p className="money">New total {money(total)}</p>
      {save.error && <p className="error">{save.error}</p>}
      <button className="btn" type="button" data-testid="save-job-items" disabled={save.pending || lines.length === 0} onClick={() => void persist(lines)}>
        {signed ? 'Save change order' : 'Save estimate items'}
      </button>
      <Link className="btn secondary" to={`/jobs/${job.id}`}>Back to the job</Link>
    </div>
  )
}

function ChangeOrderSummary({ order }: { order: Pick<ChangeOrder, 'number' | 'added' | 'removed' | 'changed' | 'previousTotal' | 'newTotal' | 'status'> }) {
  return (
    <section className="card stack" data-testid="change-order-summary">
      <strong>Change order CO{order.number}</strong>
      {order.added.map((row) => <p key={`a-${row.name}`}>Added {row.name} · {money(row.price)}</p>)}
      {order.removed.map((row) => <p key={`r-${row.name}`}>Removed {row.name} · {money(row.price)}</p>)}
      {order.changed.map((row) => <p key={`c-${row.name}`}>Changed {row.name} · {row.detail}</p>)}
      <p>Previous total {money(order.previousTotal)}</p>
      <p className="money">New total {money(order.newTotal)}</p>
      <p className="small muted">{order.status === 'signed' ? 'Signed' : 'Waiting for the customer signature'}</p>
    </section>
  )
}

export function ChangeOrderSignPage() {
  usePage('Change order', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  const order = (data.changeOrders ?? []).filter((entry) => entry.jobId === id).sort((a, b) => b.number - a.number)[0]
  const [name, setName] = useState('')
  const [signature, setSignature] = useState('')
  const [linkNote, setLinkNote] = useState('')
  if (!job || !order) return <div className="pad"><p>No change order on this job.</p><Link to={`/jobs/${id}`}>Back to the job</Link></div>
  const customer = data.customers.find((item) => item.id === job.customerId)
  return (
    <div className="pad stack" data-testid="change-order-sign">
      <h2>Sign change order CO{order.number}</h2>
      <p>{customer?.name}</p>
      <ChangeOrderSummary order={order} />
      {order.status === 'signed' ? (
        <p>Signed by {order.signatureName}.</p>
      ) : (
        <>
          <p>The original signed amount can still be collected. The added amount stays locked until this change order is signed.</p>
          <SignaturePad onChange={setSignature} />
          <label className="field">Type the customer name
            <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
          </label>
          <button
            className="btn"
            type="button"
            data-testid="save-change-order-signature"
            disabled={save.pending || !name.trim() || !signature.startsWith('data:image/')}
            onClick={() => {
              void save.run(() => save.post(`/api/jobs/${job.id}/change-orders/${order.id}/sign`, { signatureName: name, signatureDataUrl: signature })).then((result) => {
                if (result) navigate(`/jobs/${job.id}`)
              })
            }}
          >
            Save change order signature
          </button>
          <button
            className="btn secondary"
            type="button"
            data-testid="text-change-order-link"
            disabled={save.pending}
            onClick={() => {
              void save.run(() => save.post<{ detail: string; url: string }>(`/api/jobs/${job.id}/change-orders/${order.id}/send-link`, {})).then((result) => {
                if (result) setLinkNote(`${result.detail} ${result.url}`)
              })
            }}
          >
            Text signing link
          </button>
          {linkNote && <p className="small" data-testid="change-order-link-note">{linkNote}</p>}
        </>
      )}
      <section className="card stack">
        <strong>History</strong>
        {order.history.map((entry) => (
          <p key={`${entry.at}-${entry.detail}`} className="small">{new Date(entry.at).toLocaleString()} · {entry.actor} · {entry.detail}</p>
        ))}
      </section>
      {save.error && <p className="error">{save.error}</p>}
      <Link className="btn secondary" to={`/jobs/${job.id}/items`}>Add or edit items</Link>
    </div>
  )
}

type PublicChangeOrder = {
  customerName: string
  number: number
  status: 'pending' | 'signed'
  added: ChangeOrder['added']
  removed: ChangeOrder['removed']
  changed: ChangeOrder['changed']
  previousTotal: number
  newTotal: number
  signatureName: string
  business: string
  phone: string
}

export function PublicChangeOrderPage() {
  const { token = '' } = useParams()
  const [view, setView] = useState<PublicChangeOrder | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [signature, setSignature] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    api<PublicChangeOrder>(`/api/change-orders/${token}`).then(setView).catch((err: Error) => setError(err.message))
  }, [token])

  async function sign() {
    setPending(true)
    setError(null)
    try {
      const next = await api<PublicChangeOrder>(`/api/change-orders/${token}/sign`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signatureName: name, signatureDataUrl: signature }),
      })
      setView(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the signature.')
    } finally {
      setPending(false)
    }
  }

  if (error && !view) return <div className="welcome"><div className="welcome-inner"><Logo /><p className="error">{error}</p></div></div>
  if (!view) return <div className="welcome"><div className="welcome-inner"><Logo /><p>Loading the change order…</p></div></div>

  return (
    <div className="pay-page" data-testid="public-change-order">
      <header className="pay-top">
        <Logo small />
        <p className="tiny" style={{ marginTop: 10 }}>{view.business}</p>
        <h1>Change order CO{view.number}</h1>
        <p>{view.customerName}</p>
        <p className="pay-amount">{money(view.newTotal)}</p>
      </header>
      <div className="pad stack" style={{ maxWidth: 520, margin: '0 auto' }}>
        <ChangeOrderSummary order={view} />
        {view.status === 'signed' ? (
          <p data-testid="change-order-signed">Signed by {view.signatureName}. Thank you.</p>
        ) : (
          <section className="card stack">
            <p>Sign to approve the added or removed items and the new total.</p>
            <SignaturePad onChange={setSignature} />
            <label className="field">Type your name
              <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
            </label>
            <button className="btn" type="button" disabled={pending || !name.trim() || !signature.startsWith('data:image/')} onClick={() => void sign()}>
              Sign change order
            </button>
            {error && <p className="error">{error}</p>}
          </section>
        )}
        <p className="small">{view.phone}</p>
      </div>
    </div>
  )
}
