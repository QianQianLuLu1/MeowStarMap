/**
 * 导出上报协议 JSON Schema（语言中立，供未来非 TS 端消费）。
 * 用法：npm run export:schema → schemas/report.schema.json
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { reportPayloadSchema } from '../src/contracts/report.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'schemas')
mkdirSync(outDir, { recursive: true })

const jsonSchema = z.toJSONSchema(reportPayloadSchema, { io: 'input' })
const outFile = join(outDir, 'report.schema.json')
writeFileSync(outFile, `${JSON.stringify(jsonSchema, null, 2)}\n`, 'utf-8')
console.log(`[export-schema] 已导出 ${outFile}`)
