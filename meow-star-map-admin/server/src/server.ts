import { loadConfig } from './config.js'
import { createDb } from './db/index.js'
import { buildApp } from './app.js'
import { loadEnvFile } from './env.js'

loadEnvFile()

const config = loadConfig()
const { db, close } = await createDb(config.databaseUrl)

const app = await buildApp({ config, db, logger: true })

await app.listen({ host: config.host, port: config.port })
console.log(`[server] listening on http://${config.host}:${config.port}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(async () => {
      await close()
      process.exit(0)
    })
  })
}
