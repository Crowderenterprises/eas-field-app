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
  lines: Array<StatementLine & { techId: string }>
}

export type Bootstrap = StoreData & { today: string; now: string; surchargePlan: SurchargePlan; sampleData?: boolean; tapApp?: 'stripe_terminal' | 'stripe_dashboard' | 'payment_for_stripe'; stripeTerminalIosUrl?: string; techPay?: TechPaySummary[] }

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

  async function run<T>(fn: () => Promise<T>): Promise<T | null> {
    setPending(true)
    setError(null)
    try {
      const result = await fn()
      await reload()
      return result
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
      return null
    } finally {
      setPending(false)
    }
  }

  return { pending, error, run, post, patch }
}
