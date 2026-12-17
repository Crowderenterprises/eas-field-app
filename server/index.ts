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
