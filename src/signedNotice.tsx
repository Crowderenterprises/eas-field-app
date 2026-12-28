import { useEffect, useRef, useState } from 'react'
import type { Job } from '../shared/types.ts'
import { post } from './api.ts'
import { useData, useDataState } from './data.tsx'

export function signedNoticeText(customerName: string | undefined) {
  return `✅ ${customerName?.trim() || 'The customer'} signed the estimate – you can start / take payment`
}

function signedTime(iso: string) {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'
}

/** Banner shown on the job screen and job cards after the customer signs the estimate remotely. */
export function SignedNotice({ job, compact = false }: { job: Job; compact?: boolean }) {
  const { data } = useData()
  if (!job.remoteSignedAt) return null
  const customer = data.customers.find((item) => item.id === job.customerId)
  const time = signedTime(job.remoteSignedAt)
  return (
    <p className={compact ? 'signed-notice small' : 'signed-notice'} data-testid={`signed-notice-${job.id}`} role="status" style={{ background: '#e6f6ec', border: '1px solid #2e9d57', borderRadius: 10, padding: compact ? '4px 8px' : '10px 12px', margin: 0, fontWeight: 600 }}>
      {signedNoticeText(customer?.name)}{time ? <span className="small muted"> · {time}</span> : null}
    </p>
  )
}

/** Asks the server to look for new remote signatures, and shows a toast when one arrives while the app is open. */
export function SignatureWatcher() {
  const { data, reload } = useDataState()
  const seen = useRef<Set<string> | null>(null)
  const [toast, setToast] = useState('')

  useEffect(() => {
    let stopped = false
    const check = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const result = await post<{ signed: number }>('/api/estimates/check-pending', {})
        if (!stopped && result && result.signed > 0) await reload({ quiet: true })
      } catch {
        // Try again on the next check.
      }
    }
    void check()
    const timer = window.setInterval(() => { void check() }, 20_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [reload])

  useEffect(() => {
    if (!data) return
    const signedNow = data.jobs.filter((job) => job.remoteSignedAt)
    if (seen.current === null) {
      seen.current = new Set(signedNow.map((job) => job.id))
      return
    }
    const fresh = signedNow.filter((job) => !seen.current!.has(job.id))
    for (const job of signedNow) seen.current.add(job.id)
    if (!fresh.length) return
    const names = fresh.map((job) => signedNoticeText(data.customers.find((item) => item.id === job.customerId)?.name))
    setToast(names.join(' · '))
    const timer = window.setTimeout(() => setToast(''), 8000)
    return () => window.clearTimeout(timer)
  }, [data])

  if (!toast) return null
  return (
    <div className="signed-toast" data-testid="signed-toast" role="status" style={{ position: 'fixed', left: 12, right: 12, bottom: 80, zIndex: 1000, background: '#1f7a43', color: '#fff', borderRadius: 12, padding: '12px 14px', fontWeight: 600, boxShadow: '0 4px 16px rgba(0,0,0,.25)' }}>
      {toast}
    </div>
  )
}
