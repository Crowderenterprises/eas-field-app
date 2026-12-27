export type ClientErrorNote = {
  at: string
  message: string
  page: string
}

const recent: ClientErrorNote[] = []
let installed = false

function note(message: string) {
  const text = message.trim().slice(0, 300)
  if (!text) return
  const page = window.location.pathname
  const at = new Date().toISOString()
  recent.push({ at, message: text, page })
  if (recent.length > 20) recent.shift()
  void fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: text, page, stack: '' }),
  }).catch(() => undefined)
}

export function recentClientErrors(): ClientErrorNote[] {
  return recent.slice()
}

export function installClientErrorCapture() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (event) => {
    note(event.message || 'Client error')
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    note(reason instanceof Error ? reason.message : String(reason ?? 'Unhandled rejection'))
  })
}
