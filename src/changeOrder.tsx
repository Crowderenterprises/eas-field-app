import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { diffLines, snapshotLines, UPSELL_IDS } from '../shared/changeOrders.ts'
import { lineAmount } from '../shared/selectors.ts'
import { money } from '../shared/format.ts'
import { commitLinePrice, commitPrice, commitQuantity } from '../shared/numberField.ts'
import type { CatalogItem, ChangeOrder } from '../shared/types.ts'
import { api } from './api.ts'
import { useData, useSave } from './data.tsx'
import { PriceField, QuantityField } from './numberField.tsx'
import { SignaturePad } from './signPad.tsx'
import { jobIsSigned } from './showUp.tsx'
import { GrowTextarea } from './growText.tsx'
import { focusCustomItem } from './customItem.tsx'
import { ActionError, Logo, usePage } from './ui.tsx'

type DraftLine = {
  id: string
  catalogId: string | null
  name: string
  description: string
  quantity: number
  price: number
  qtyText?: string
  priceText?: string
}

function newId() {
  return `line_${Math.random().toString(16).slice(2, 10)}`
}


function priceBookGroups(catalog: CatalogItem[]) {
  const groups: [string, CatalogItem[]][] = []
  const items = catalog.filter((item) => item.active).slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
  for (const item of items) {
    const category = item.category?.trim() || 'Other'
    const group = groups.find(([name]) => name === category)
    if (group) group[1].push(item)
    else groups.push([category, [item]])
  }
  return groups
}

export function JobItemsPage() {
  usePage('Estimate', true)
  const { id = '' } = useParams()
  const { data } = useData()
  const save = useSave()
  const navigate = useNavigate()
  const job = data.jobs.find((item) => item.id === id)
  const pending = (data.changeOrders ?? []).find((order) => order.jobId === id && order.status === 'pending')
  const signed = Boolean(job && jobIsSigned(data, job))
  const [lines, setLines] = useState<DraftLine[]>([])
  const [customName, setCustomName] = useState('')
  const [customPrice, setCustomPrice] = useState('')
  const [customQty, setCustomQty] = useState('1')
  const [customDescription, setCustomDescription] = useState('')
  const [bookChoice, setBookChoice] = useState('')
  const [params] = useSearchParams()
  const startCustom = params.get('custom') === '1'
  const [customOpen, setCustomOpen] = useState(startCustom)
  const customNameRef = useRef<HTMLInputElement>(null)
  const jobLoaded = Boolean(job)

  useEffect(() => {
    if (jobLoaded && startCustom) focusCustomItem(customNameRef.current)
  }, [jobLoaded, startCustom, id])

  function openCustom() {
    flushSync(() => setCustomOpen(true))
    focusCustomItem(customNameRef.current)
  }

  function closeCustom() {
    setCustomOpen(false)
    setCustomName('')
    setCustomPrice('')
    setCustomQty('1')
    setCustomDescription('')
    setNoChangeNote('')
  }
  const [noChangeNote, setNoChangeNote] = useState('')
  const [customError, setCustomError] = useState('')
  const [savedNote, setSavedNote] = useState('')
  const savingRef = useRef(false)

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
  }, [job?.id, job?.updatedAt, pending?.id])

  useEffect(() => {
    setNoChangeNote('')
  }, [job?.id])

  if (!job) return <div className="pad">Job not found.</div>

  const upsells = UPSELL_IDS.map((catalogId) => data.catalog.find((item) => item.id === catalogId && item.active)).filter((item): item is CatalogItem => Boolean(item))
  const total = lines.reduce((sum, line) => sum + lineAmount({
    quantity: line.qtyText !== undefined ? commitQuantity(line.qtyText) : line.quantity,
    price: line.priceText !== undefined ? commitLinePrice(line.priceText, line.price) : line.price,
  }), 0)

  function committed(next: DraftLine[]) {
    return next.map((line) => ({
      ...line,
      quantity: commitQuantity(line.qtyText ?? String(line.quantity)),
      price: commitLinePrice(line.priceText ?? String(line.price), line.price),
      qtyText: undefined,
      priceText: undefined,
    }))
  }

  function editLines(update: (current: DraftLine[]) => DraftLine[]) {
    setNoChangeNote('')
    setSavedNote('')
    setLines(update)
  }

  function addCatalog(item: CatalogItem) {
    editLines((current) => [...current, {
      id: newId(),
      catalogId: item.id,
      name: item.name,
      description: item.description,
      quantity: 1,
      price: item.price,
    }])
  }

  function customPending() {
    return customOpen && Boolean(customName.trim() || customDescription.trim() || customPrice.trim())
  }

  async function persist(next: DraftLine[], destination: 'job' | 'stay' | 'send' = 'job') {
    if (savingRef.current) return
    const includedCustom = customPending()
    let combined = next
    if (includedCustom) {
      setCustomError('')
      const price = Number(customPrice)
      let error = ''
      if (!customName.trim()) error = 'Enter a name for this custom item.'
      else if (!customPrice.trim() || !Number.isFinite(price) || price < 0 || (price > 0 && price < 1) || price > 20000) {
        error = 'Enter a price of $0 or between $1 and $20,000.'
      } else if (next.length >= 20) error = 'This estimate can hold up to 20 items.'
      if (error) {
        setCustomError(error)
        focusCustomItem(customNameRef.current)
        return
      }
      combined = [...next, {
        id: newId(),
        catalogId: null,
        name: customName.trim(),
        description: customDescription.trim(),
        quantity: commitQuantity(customQty),
        price: commitPrice(customPrice),
      }]
    }
    const saved = committed(combined)
    if (signed) {
      const diff = diffLines(snapshotLines(job!.lines), saved.map((line) => ({
        id: line.id,
        catalogId: line.catalogId,
        name: line.name,
        description: line.description,
        quantity: line.quantity,
        price: line.price,
      })))
      if (diff.added.length + diff.removed.length + diff.changed.length === 0) {
        setNoChangeNote('Change an item before saving.')
        return
      }
    }
    savingRef.current = true
    setNoChangeNote('')
    setSavedNote('')
    try {
      const result = await save.run(() => save.post<{ mode: string; changeOrder: ChangeOrder | null }>('/api/jobs/' + job!.id + '/items', { lines: saved }))
      if (!result) {
        if (includedCustom) setCustomError('The custom item was not saved.')
        return
      }
      setLines(saved)
      if (includedCustom) closeCustom()
      if (result.changeOrder) navigate('/jobs/' + job!.id + '/change-order')
      else if (destination === 'send') navigate('/jobs/' + job!.id + '/send?kind=estimate')
      else if (destination === 'stay') setSavedNote('Custom item saved to the estimate.')
      else navigate('/jobs/' + job!.id)
    } finally {
      savingRef.current = false
    }
  }

  function sendEstimate(event: { preventDefault: () => void }) {
    if (savingRef.current) {
      event.preventDefault()
      return
    }
    const current = committed(lines)
    const normalized = (rows: { id: string; catalogId: string | null; name: string; description?: string; quantity: number; price: number }[]) =>
      JSON.stringify(rows.map((line) => [line.id, line.catalogId, line.name, line.description ?? '', line.quantity || 1, line.price]))
    if (customPending() || normalized(current) !== normalized(job!.lines)) {
      event.preventDefault()
      if (current.length === 0 && !customPending()) {
        setNoChangeNote('Keep at least one line on the job.')
        return
      }
      void persist(lines, 'send')
    }
  }

  return (
    <div className="pad stack" data-testid="job-items">
      <h2>Estimate</h2>
      <p className="small muted">{signed ? 'This estimate is signed. Saving creates a change order for the customer to sign. You can still add or edit items for an upsell.' : 'Add or edit the services on this estimate.'}</p>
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
      <label className="field" data-testid="price-book">Price book
        <select
          data-testid="price-book-select"
          value={bookChoice}
          onChange={(event) => {
            const value = event.target.value
            if (value === 'custom') {
              setBookChoice('')
              openCustom()
              return
            }
            const item = data.catalog.find((entry) => entry.id === value && entry.active)
            if (item) addCatalog(item)
            setBookChoice('')
          }}
        >
          <option value="">Choose a service</option>
          {priceBookGroups(data.catalog).map(([category, items]) => (
            <optgroup key={category} label={category}>
              {items.map((item) => (
                <option key={item.id} value={item.id}>{item.name} · {money(item.price)}</option>
              ))}
            </optgroup>
          ))}
          <option value="custom">Custom item (manual)</option>
        </select>
      </label>
      <button className="btn add-custom-item" type="button" data-testid="add-custom-item" aria-expanded={customOpen} onClick={openCustom}>+ Custom item</button>
      {customOpen && <form className="card stack" data-testid="custom-item" onSubmit={(event) => {
        event.preventDefault()
        if (savingRef.current) return
        if (!customPending()) {
          setCustomError('Enter a name for this custom item.')
          return
        }
        void persist(lines, 'stay')
      }}>
        <strong>Custom item</strong>
        <input ref={customNameRef} aria-label="Item name" placeholder="Item name" maxLength={80} data-testid="custom-item-name" value={customName} onChange={(event) => { setNoChangeNote(''); setCustomName(event.target.value) }} />
        <GrowTextarea placeholder="Details" data-testid="custom-line-description" value={customDescription} onChange={(event) => { setNoChangeNote(''); setCustomDescription(event.target.value) }} />
        <div className="row">
          <QuantityField
            value={commitQuantity(customQty || '1')}
            draft={customQty}
            testId="custom-qty"
            onDraft={setCustomQty}
            onCommit={(next) => setCustomQty(String(next))}
          />
          <input placeholder="Price" aria-label="Price" data-testid="custom-item-price" inputMode="decimal" value={customPrice} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setCustomPrice(event.target.value.replace(/[^\d.]/g, ''))} onBlur={() => setCustomPrice((current) => current.trim() === '' ? '' : String(commitLinePrice(current, 1)))} />
        </div>
        {customError && <p className="error" role="alert">{customError}{save.error ? ' ' + save.error : ''}</p>}
        <button className="btn" type="submit" data-testid="save-custom-item" disabled={save.pending}>
          {save.pending ? 'Saving…' : signed ? 'Add custom line to change order' : 'Add custom line'}
        </button>
        <button className="btn ghost" type="button" data-testid="cancel-custom-item" disabled={save.pending} onClick={() => { setCustomError(''); closeCustom() }}>Cancel</button>
      </form>}
      {savedNote && <p role="status" data-testid="custom-item-saved">{savedNote}</p>}
      {lines.map((line, index) => (
        <section className="card stack" key={line.id}>
          <strong>{line.name}</strong>
          {job.unpricedCustomLineIds?.includes(line.id) && line.price === 0 && <p className="small" role="status">This custom item needs a price before the customer signs.</p>}
          <label className="field">Description
            <GrowTextarea data-testid={`line-description-${line.id}`} value={line.description} onChange={(event) => editLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, description: event.target.value } : row))} />
          </label>
          <div className="row">
            <label className="field">Qty
              <QuantityField
                value={line.quantity}
                draft={line.qtyText}
                testId={`qty-${line.id}`}
                onDraft={(text) => editLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, qtyText: text } : row))}
                onCommit={(next) => editLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: next, qtyText: undefined } : row))}
              />
            </label>
            <label className="field">Price
              <PriceField
                value={line.price}
                draft={line.priceText}
                testId={`price-${line.id}`}
                onDraft={(text) => editLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, priceText: text } : row))}
                onCommit={(next) => editLines((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, price: next, priceText: undefined } : row))}
              />
            </label>
          </div>
          {(line.quantity || 1) !== 1 && <p className="small" data-testid={`line-amount-${line.id}`}>{line.quantity} × {money(line.price)} = <span className="money">{money(lineAmount(line))}</span></p>}
          <button className="btn ghost" type="button" onClick={() => editLines((current) => current.filter((row) => row.id !== line.id))}>Remove</button>
        </section>
      ))}
      <p className="money">New total {money(total)}</p>
      {noChangeNote && <p className="error" role="alert" data-testid="change-order-no-change">{noChangeNote}</p>}
      <ActionError message={save.error} />
      <button className="btn" type="button" data-testid="save-job-items" disabled={save.pending || lines.length === 0} onClick={() => void persist(lines)}>
        {signed ? 'Save change order' : 'Save estimate items'}
      </button>
      {!signed && <Link className="btn" to={`/jobs/${job.id}/send?kind=estimate`} data-testid="send-estimate" onClick={sendEstimate}>Send estimate</Link>}
      <Link className="btn secondary" to={`/jobs/${job.id}`}>Back to the job</Link>
    </div>
  )
}

function ChangeOrderSummary({ order }: { order: Pick<ChangeOrder, 'number' | 'added' | 'removed' | 'changed' | 'previousTotal' | 'newTotal' | 'status'> }) {
  return (
    <section className="card stack" data-testid="change-order-summary">
      <strong>Change order CO{order.number}</strong>
      {order.added.map((row) => <p key={`a-${row.name}`} className="keep-lines">Added {row.name} · {money(row.price)}{row.detail ? ` · ${row.detail}` : ''}</p>)}
      {order.removed.map((row) => <p key={`r-${row.name}`} className="keep-lines">Removed {row.name} · {money(row.price)}{row.detail ? ` · ${row.detail}` : ''}</p>)}
      {order.changed.map((row) => <p key={`c-${row.name}`} className="keep-lines">Changed {row.name} · {row.detail}</p>)}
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
            Send signing link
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
      <ActionError message={save.error} />
      <Link className="btn secondary" to={`/jobs/${job.id}/items`}>Estimate</Link>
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
