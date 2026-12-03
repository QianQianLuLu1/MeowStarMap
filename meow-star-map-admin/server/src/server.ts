import { loadConfig } from './config.js'
import { createDb } from './db/index.js'
import { buildApp } from './app.js'

const config = loadConfig()
const { db, sqlite } = createDb(config.dbPath)

const app = await buildApp({ config, db, logger: true })

await app.listen({ host: config.host, port: config.port })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => {
      sqlite.close()
      process.exit(0)
    })
  })
}
