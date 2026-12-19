import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

export function SignaturePad({ onChange }: { onChange: (value: string) => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    canvas.width = rect.width * ratio
    canvas.height = rect.height * ratio
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.4
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#1B354B'
  }, [])

  function point(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = ref.current!
    const rect = canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  return (
    <div className="stack">
      <canvas
        ref={ref}
        className="sign-pad"
        data-testid="sign-pad"
        onPointerDown={(event) => {
          drawing.current = true
          event.currentTarget.setPointerCapture(event.pointerId)
          const ctx = ref.current?.getContext('2d')
          if (!ctx) return
          const p = point(event)
          ctx.beginPath()
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(p.x + 0.1, p.y)
          ctx.stroke()
        }}
        onPointerMove={(event) => {
          if (!drawing.current) return
          const ctx = ref.current?.getContext('2d')
          if (!ctx) return
          const p = point(event)
          ctx.lineTo(p.x, p.y)
          ctx.stroke()
        }}
        onPointerUp={() => {
          drawing.current = false
          if (ref.current) onChange(ref.current.toDataURL('image/png'))
        }}
      />
      <button
        className="btn ghost"
        type="button"
        onClick={() => {
          const canvas = ref.current
          const ctx = canvas?.getContext('2d')
          if (!canvas || !ctx) return
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          onChange('')
        }}
      >
        Clear signature
      </button>
    </div>
  )
}
