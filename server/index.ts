import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { bootErrorMessage, bootErrorStatus, bootLog } from './bootLog.ts'
import { Store } from './store.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataFile = process.env.DATA_FILE || path.join(root, 'data', 'store.json')
const port = Number(process.env.PORT) || 3000

bootLog('process', { status: 'started' })
const store = await Store.open(dataFile)
bootLog('local-admin', { status: 'started' })
await store.ensureLocalAdmin()
bootLog('local-admin', { status: 'ok' })
const { app } = createApp(dataFile, store)

app.listen(port, '0.0.0.0', () => {
  console.log(`Express Air listening on http://0.0.0.0:${port}`)
  bootLog('listen', { status: 'ok', port })
})

const pullMinutes = Number(process.env.HIGHLEVEL_PULL_MINUTES || 15)
if (process.env.HIGHLEVEL_TOKEN && process.env.HIGHLEVEL_LOCATION_ID && Number.isFinite(pullMinutes) && pullMinutes > 0) {
  const pull = (label: string) => {
    bootLog(label, { status: 'started' })
    return store.importHighLevel().then((result) => {
      bootLog(label, { status: 'ok', created: result.created, updated: result.updated, mode: result.mode })
    }).catch((error: unknown) => {
      bootLog(label, { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
    })
  }
  void pull('startup-pull')
  setInterval(() => {
    void pull('scheduled-pull')
    if (process.env.HIGHLEVEL_SEND === '1') {
      store.reconcileHighLevel().catch((error: unknown) => {
        bootLog('reconcile', { status: 'error', statusCode: bootErrorStatus(error), message: bootErrorMessage(error) })
      })
    }
  }, pullMinutes * 60 * 1000).unref()
} else {
  bootLog('startup-pull', { status: 'skipped', reason: 'highlevel-not-configured' })
}
