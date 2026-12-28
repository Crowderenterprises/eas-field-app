import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SurchargePlan } from '../shared/billing.ts'
import type { StatementLine } from '../shared/selectors.ts'
import type { StoreData } from '../shared/types.ts'
import { api, patch, post } from './api.ts'
import { useSession } from './session.tsx'

export type TechPaySummary = {
  techId: string
  earned: number
  tips: number
  tipPay: number
  paidOut: number
  balance: number
  cashHeld: number
  cashTips: number
  cardTips: number
  handedIn: number
  cashCollected: number
  net: number
  weekStart?: string
  weekEnd?: string
  payoutDate?: string
  payoutWeekday?: string
  weekEarned?: number
  weekCardTips?: number
  weekCashTips?: number
  weekCashHeld?: number
  weekHandedIn?: number
  weekNet?: number
  lines: Array<StatementLine & { techId: string }>
}

export type DemoIdentity = { id: string; name: string; color: string }
export type Bootstrap = StoreData & { today: string; now: string; surchargePlan: SurchargePlan; sampleData?: boolean; customerTexts?: boolean; liveCharges?: boolean; tapApp?: 'stripe_terminal' | 'stripe_dashboard' | 'payment_for_stripe'; stripeTerminalIosUrl?: string; techPay?: TechPaySummary[]; demoIdentities?: DemoIdentity[] }

type ReloadOptions = { quiet?: boolean; force?: boolean }

type DataValue = {
  data: Bootstrap | null
  loading: boolean
  error: string | null
  reload: (options?: ReloadOptions) => Promise<void>
  patchLocal: (updater: (current: Bootstrap) => Bootstrap) => void
}

const Ctx = createContext<DataValue | null>(null)

export function DataProvider({ children }: { children: ReactNode }) {
  const { ready, session } = useSession()
  const token = session?.token ?? ''
  const identity = `${session?.role ?? ''}:${session?.techId ?? ''}:${token}`
  const [data, setData] = useState<Bootstrap | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const dataRef = useRef<Bootstrap | null>(null)
  const inflight = useRef<Promise<void> | null>(null)
  const requestSeq = useRef(0)
  dataRef.current = data

  const patchLocal = useCallback((updater: (current: Bootstrap) => Bootstrap) => {
    requestSeq.current += 1
    setData((current) => (current ? updater(current) : current))
  }, [])

  const reload = useCallback(async (options?: ReloadOptions) => {
    const force = options?.force === true
    if (!force && inflight.current) return inflight.current
    const quiet = options?.quiet === true
    const seq = ++requestSeq.current
    const task = (async () => {
      try {
        const next = await api<Bootstrap>('/api/bootstrap')
        if (seq === requestSeq.current) {
          setData(next)
          setError(null)
        }
      } catch (err) {
        if (seq === requestSeq.current && (!quiet || !dataRef.current)) {
          setError(err instanceof Error ? err.message : 'Could not load data.')
        }
      } finally {
        setLoading(false)
      }
    })()
    inflight.current = task
    try {
      await task
    } finally {
      if (inflight.current === task) inflight.current = null
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    setLoading(true)
    void reload()
  }, [ready, identity, reload])

  useEffect(() => {
    if (!ready) return
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !dataRef.current) return
      void reload({ quiet: true })
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(refresh, 60_000)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [ready, reload])

  const value = useMemo(() => ({ data, loading, error, reload, patchLocal }), [data, loading, error, reload, patchLocal])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useData(): DataValue & { data: Bootstrap } {
  const value = useContext(Ctx)
  if (!value) throw new Error('Data missing')
  if (!value.data) throw new Error('Data not ready')
  return { ...value, data: value.data }
}

export function useDataState(): DataValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('Data missing')
  return value
}

export function useSave() {
  const { reload } = useData()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  async function run<T>(fn: () => Promise<T>, key?: string): Promise<T | null> {
    setPending(true)
    if (key) {
      setErrors((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
    } else {
      setError(null)
    }
    try {
      const result = await fn()
      // Refresh in the background so the button is free as soon as the save itself is done.
      void reload({ force: true, quiet: true })
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save.'
      if (key) setErrors((current) => ({ ...current, [key]: message }))
      else setError(message)
      return null
    } finally {
      setPending(false)
    }
  }

  return { pending, error, errors, errorFor: (key: string) => errors[key] ?? null, run, post, patch }
}
