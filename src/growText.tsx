import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react'

function grow(node: HTMLTextAreaElement | null) {
  if (!node) return
  node.style.height = 'auto'
  node.style.height = `${Math.max(node.scrollHeight, 96)}px`
}

/** Multi-line field. Return inserts a newline and does not submit the form. */
export function GrowTextarea({ value, onChange, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    grow(ref.current)
  }, [value])
  return (
    <textarea
      {...props}
      ref={ref}
      className={className ? `grow-text ${className}` : 'grow-text'}
      value={value}
      rows={3}
      enterKeyHint="enter"
      onChange={(event) => {
        grow(event.currentTarget)
        onChange?.(event)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.stopPropagation()
        props.onKeyDown?.(event)
      }}
    />
  )
}
