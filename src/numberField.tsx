import { useState } from 'react'
import { commitLinePrice, commitPrice, commitQuantity, priceDraft, quantityDraft } from '../shared/numberField.ts'

export function QuantityField({
  value,
  draft,
  onDraft,
  onCommit,
  testId,
}: {
  value: number
  draft?: string
  onDraft: (text: string) => void
  onCommit: (next: number) => void
  testId?: string
}) {
  const shown = draft ?? String(value)
  return (
    <div className="stepper">
      <button
        className="step"
        type="button"
        aria-label="Decrease quantity"
        data-testid={testId ? `${testId}-minus` : undefined}
        disabled={commitQuantity(shown) <= 1}
        onClick={() => onCommit(Math.max(1, commitQuantity(shown) - 1))}
      >
        −
      </button>
      <input
        inputMode="numeric"
        pattern="[0-9]*"
        aria-label="Quantity"
        data-testid={testId}
        value={shown}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onDraft(quantityDraft(event.target.value))}
        onBlur={() => onCommit(commitQuantity(shown))}
      />
      <button
        className="step"
        type="button"
        aria-label="Increase quantity"
        data-testid={testId ? `${testId}-plus` : undefined}
        disabled={commitQuantity(shown) >= 999}
        onClick={() => onCommit(Math.min(999, commitQuantity(shown) + 1))}
      >
        +
      </button>
    </div>
  )
}

export function DecimalInput({
  value,
  onCommit,
  disabled,
  testId,
}: {
  value: number
  onCommit: (next: number) => void
  disabled?: boolean
  testId?: string
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? String(value)
  return (
    <input
      inputMode="decimal"
      aria-label="Amount"
      data-testid={testId}
      disabled={disabled}
      value={shown}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(priceDraft(event.target.value))}
      onBlur={() => {
        onCommit(commitPrice(shown, value))
        setText(null)
      }}
    />
  )
}

export function PriceField({
  value,
  draft,
  onDraft,
  onCommit,
  testId,
}: {
  value: number
  draft?: string
  onDraft: (text: string) => void
  onCommit: (next: number) => void
  testId?: string
}) {
  const shown = draft ?? String(value)
  return (
    <input
      inputMode="decimal"
      aria-label="Price"
      data-testid={testId}
      value={shown}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => onDraft(priceDraft(event.target.value))}
      onBlur={() => onCommit(commitLinePrice(shown, value))}
    />
  )
}
