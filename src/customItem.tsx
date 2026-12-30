import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { priceDraft, quantityDraft } from '../shared/numberField.ts'
import { GrowTextarea } from './growText.tsx'

export type CustomItem = {
  catalogId: null
  name: string
  description: string
  quantity: number
  price: number
}

export const CUSTOM_PENDING_MESSAGE = 'Add the custom item you are writing, or tap Cancel, before saving.'

export function focusCustomItem(input: HTMLInputElement | null) {
  if (!input) return
  input.focus({ preventScroll: true })
  input.closest('.card')?.scrollIntoView({ block: 'center', behavior: 'auto' })
}

export function CustomItemPicker({
  onAdd,
  onPendingChange,
  hidePrice = false,
  limit,
  count = 0,
  saveHint,
}: {
  onAdd: (item: CustomItem) => void
  onPendingChange?: (pending: boolean) => void
  hidePrice?: boolean
  limit?: number
  count?: number
  /** Shown after adding when the surrounding form still needs to be saved. */
  saveHint?: string
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [price, setPrice] = useState('')
  const [error, setError] = useState('')
  const [added, setAdded] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const pending = open && Boolean(name.trim() || description.trim() || price.trim() || quantity !== '1')

  useEffect(() => {
    onPendingChange?.(pending)
  }, [pending, onPendingChange])

  function close() {
    setOpen(false)
    setName('')
    setDescription('')
    setQuantity('1')
    setPrice('')
    setError('')
    onPendingChange?.(false)
  }

  function add() {
    setError('')
    if (!name.trim()) {
      setError('Enter a name for this custom item.')
      return
    }
    const qty = Number(quantity)
    if (!Number.isInteger(qty) || qty < 1 || qty > 999) {
      setError('Quantity needs to be a whole number from 1 to 999.')
      return
    }
    const value = hidePrice ? 0 : Number(price)
    if (!hidePrice && (!price.trim() || !Number.isFinite(value) || value < 0 || (value > 0 && value < 1) || value > 20000)) {
      setError('Enter a price of $0 or between $1 and $20,000.')
      return
    }
    if (limit !== undefined && count >= limit) {
      setError(`This estimate can hold up to ${limit} items.`)
      return
    }
    setAdded(true)
    onAdd({
      catalogId: null,
      name: name.trim(),
      description: description.trim(),
      quantity: qty,
      price: Math.round(value * 100) / 100,
    })
    close()
  }

  return (
    <>
      <button
        className="btn add-custom-item"
        type="button"
        data-testid="add-custom-item"
        aria-expanded={open}
        onClick={() => {
          flushSync(() => setOpen(true))
          focusCustomItem(nameRef.current)
        }}
      >
        + Custom item
      </button>
      {open && (
        <div
          className="card stack custom-item-panel"
          data-testid="custom-item"
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
              event.preventDefault()
              event.stopPropagation()
              add()
            }
          }}
        >
          <strong>Custom item</strong>
          <label className="field">Item name
            <input ref={nameRef} placeholder="Item name" maxLength={80} data-testid="custom-item-name" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">Details (optional)
            <GrowTextarea placeholder="Details" maxLength={1000} data-testid="custom-line-description" value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <div className="custom-item-numbers">
            <label className="field">Qty
              <input inputMode="numeric" pattern="[0-9]*" data-testid="custom-qty" value={quantity} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setQuantity(quantityDraft(event.target.value))} />
            </label>
            {!hidePrice && (
              <label className="field">Price for one
                <input placeholder="Price" inputMode="decimal" data-testid="custom-item-price" value={price} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setPrice(priceDraft(event.target.value))} />
              </label>
            )}
          </div>
          {hidePrice && <p className="small muted">The owner or technician will set the price for this item.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn secondary" type="button" data-testid="save-custom-item" onClick={add}>Add custom item</button>
          <button className="btn ghost" type="button" data-testid="cancel-custom-item" onClick={close}>Cancel</button>
        </div>
      )}
      {!open && added && saveHint && <p className="small" role="status" data-testid="custom-item-hint">{saveHint}</p>}
    </>
  )
}
