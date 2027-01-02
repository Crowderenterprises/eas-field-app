import { AsyncLocalStorage } from 'node:async_hooks'

/** While a locked save runs, CRM notes are only queued and delivered after the save returns. */
const deferral = new AsyncLocalStorage<boolean>()

export function runWithDeferredCrm<T>(fn: () => Promise<T>): Promise<T> {
  return deferral.run(true, fn)
}

export function deferCrmDelivery(): boolean {
  return deferral.getStore() === true
}

export function crmSendArmed(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.HIGHLEVEL_TOKEN?.trim()) && env.HIGHLEVEL_SEND === '1'
}
