import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { bootErrorMessage, bootErrorStatus, bootLog } from './bootLog.ts'
import { estimatesConfigured } from './estimatesApi.ts'
import { pullIntervalMs, pullIntervalSeconds } from './highlevelPull.ts'
import { Store } from './store.ts'
import { liveLocationsFor } from './locations.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataFile = process.env.DATA_FILE || path.join(root, 'data', 'store.json')
const port = Number(process.env.PORT) || 3000

bootLog('process', { status: 'started' })
const store = await Store.open(dataFile)
bootLog('local-admin', { status: 'started' })
await store.ensureLocalAdmin()
bootLog('local-admin', { status: 'ok' })
const { app } = createApp(dataFile, store)

process.on('uncaughtException', (error) => {
  bootLog('uncaught', { status: 'error', message: bootErrorMessage(error) })
  void store.recordServerError(error, 'process').catch(() => undefined)
})
process.on('unhandledRejection', (error) => {
  bootLog('unhandled-rejection', { status: 'error', message: bootErrorMessage(error) })
  void store.recordServerError(error, 'process').catch(() => undefined)
})

store.resumeMbSync()

void store.resumePendingOnMyWay().catch((error: unknown) => {
  bootLog('resume-background', { status: 'error', message: bootErrorMessage(error) })
})

void store.armAutoPayLinks()
  .then((armed) => { if (armed.armed) bootLog('auto-pay-link', { status: 'armed', since: armed.since }) })
  .catch((error: unknown) => { bootLog('auto-pay-link', { status: 'error', message: bootErrorMessage(error) }) })

app.listen(port, '0.0.0.0', () => {
  console.log(`Express Air listening on http://0.0.0.0:${port}`)
  bootLog('listen', { status: 'ok', port })
})

const pullSeconds = pullIntervalSeconds()
if (process.env.HIGHLEVEL_TOKEN && process.env.HIGHLEVEL_LOCATION_ID && pullSeconds > 0) {
  void store.pullHighLevelIfDue('startup-pull', { quiet: true }).catch((error: unknown) => {
    bootLog('startup-pull', { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
  })
  setInterval(() => {
    void store.pullHighLevelIfDue('scheduled-pull', { quiet: true })
    if (process.env.HIGHLEVEL_SEND === '1') {
      store.reconcileHighLevel().catch((error: unknown) => {
        bootLog('reconcile', { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
      })
    }
  }, pullIntervalMs()).unref()
} else {
  bootLog('startup-pull', { status: 'skipped', reason: 'highlevel-not-configured' })
}

const signaturePollSeconds = (() => {
  const raw = Number(process.env.ESTIMATE_SIGNATURE_POLL_SECONDS)
  return Number.isFinite(raw) && raw >= 0 ? raw : 60
})()
if (estimatesConfigured() && signaturePollSeconds > 0) {
  let checkingSignatures = false
  const runSignaturePoll = () => {
    if (checkingSignatures) return
    checkingSignatures = true
    void store.armAutoPayLinks()
      .then(() => store.checkPendingSignatures())
      .then(async (result) => {
        await store.checkSignedEstimatesWithoutJob().catch(() => undefined)
        await store.processAutoPayLinks()
        if (result.signed > 0) bootLog('pending-signatures', { status: 'ok', checked: result.checked, signed: result.signed })
      })
      .catch((error: unknown) => {
        bootLog('pending-signatures', { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
      })
      .finally(() => { checkingSignatures = false })
  }
  setInterval(runSignaturePoll, signaturePollSeconds * 1000).unref()
  setTimeout(runSignaturePoll, 15_000).unref()
}

const locations = liveLocationsFor(store)
locations.start()

let shuttingDown = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    if (shuttingDown) return
    shuttingDown = true
    locations.stop()
    const timeout = setTimeout(() => process.exit(0), 5000)
    timeout.unref()
    void locations.flush()
      .catch(() => console.error('Could not save technician locations during shutdown.'))
      .finally(() => process.exit(0))
  })
}
