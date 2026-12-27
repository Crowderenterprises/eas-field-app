import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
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
export type Bootstrap = StoreData & { today: string; now: string; surchargePlan: SurchargePlan; sampleData?: boolean; tapApp?: 'stripe_terminal' | 'stripe_dashboard' | 'payment_for_stripe'; stripeTerminalIosUrl?: string; techPay?: TechPaySummary[]; demoIdentities?: DemoIdentity[] }

type DataValue = {
  data: Bootstrap | null
  loading: boolean
  error: string | null
  reload: () => Promise<void>
}

const Ctx = createContext<DataValue | null>(null)

export function DataProvider({ children }: { children: ReactNode }) {
  const { ready, session } = useSession()
  const token = session?.token ?? ''
  const identity = `${session?.role ?? ''}:${session?.techId ?? ''}:${token}`
  const [data, setData] = useState<Bootstrap | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const next = await api<Bootstrap>('/api/bootstrap')
      setData(next)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the demo.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    setLoading(true)
    void reload()
  }, [ready, identity, reload])

  const value = useMemo(() => ({ data, loading, error, reload }), [data, loading, error, reload])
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
      await reload()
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
