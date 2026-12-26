import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { Store } from './store.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataFile = process.env.DATA_FILE || path.join(root, 'data', 'store.json')
const port = Number(process.env.PORT) || 3000

const store = await Store.open(dataFile)
await store.ensureLocalAdmin()
const { app } = createApp(dataFile, store)

app.listen(port, '0.0.0.0', () => {
  console.log(`Express Air listening on http://0.0.0.0:${port}`)
})

const pullMinutes = Number(process.env.HIGHLEVEL_PULL_MINUTES || 15)
if (process.env.HIGHLEVEL_TOKEN && process.env.HIGHLEVEL_LOCATION_ID && Number.isFinite(pullMinutes) && pullMinutes > 0) {
  store.importHighLevel().catch(() => undefined)
  setInterval(() => {
    store.importHighLevel().catch(() => undefined)
    if (process.env.HIGHLEVEL_SEND === '1') store.reconcileHighLevel().catch(() => undefined)
  }, pullMinutes * 60 * 1000).unref()
}
