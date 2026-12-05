import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { PluginContext } from './context'

export interface ServerIdentity {
  serverId: string
  serverName: string
  publicKeyPem: string
  privateKeyPem: string
  createdAt: string
}

const STORAGE_KEY = 'server.identity'

export async function ensureServerIdentity(ctx: PluginContext): Promise<ServerIdentity> {
  const existing = await ctx.storage.get<ServerIdentity>(STORAGE_KEY)
  if (existing?.serverId && existing.publicKeyPem) return existing
  const keys = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  const identity: ServerIdentity = {
    serverId: randomUUID(),
    serverName: '喵星图',
    publicKeyPem: keys.publicKey,
    privateKeyPem: keys.privateKey,
    createdAt: new Date().toISOString()
  }
  await ctx.storage.set(STORAGE_KEY, identity)
  return identity
}
