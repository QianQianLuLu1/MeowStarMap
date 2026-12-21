#!/usr/bin/env node
/**
 * 本地探针：只读检查 nuan5_decryption.dll 的 ABI 与本地导出符号可否绑定。
 * 明确不绑定、不调用任何联网函数（cloth_diy_decode_network / home_build_decode_network）。
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const require = createRequire(import.meta.url)
const koffi = require('koffi')

const dllPath = path.resolve('lib', 'nuan5_decryption.dll')
if (!existsSync(dllPath)) {
  console.error(`[probe] ✗ 缺少 ${dllPath}`)
  process.exit(1)
}

const lib = koffi.load(dllPath)
const CBytes = koffi.struct('ProbeCBytes', {
  data: koffi.pointer('uint8_t'),
  len: 'size_t',
  cap: 'size_t'
})
const Result = koffi.struct('ProbeResult', { status: 'uint32_t', bytes: CBytes })
const VoidPtr = koffi.pointer('void')
const U8Ptr = koffi.pointer('uint8_t')

const checks = [
  ['abi_version', 'uint32_t', []],
  ['media_decrypt', Result, [U8Ptr, 'size_t', VoidPtr]],
  ['media_decode_file_bytes_unchecked', Result, [U8Ptr, 'size_t', U8Ptr, 'size_t', VoidPtr]],
  ['media_key_camera_param', VoidPtr, []],
  ['media_key_from_str', VoidPtr, ['string']],
  ['free_media_key', 'void', [VoidPtr]],
  ['free_c_bytes', 'void', [CBytes]],
  ['media_encode_camera_params_bytes', Result, [U8Ptr, 'size_t']],
  ['cloth_diy_share_code_from_code_str', VoidPtr, ['string']],
  ['cloth_diy_share_code_timestamp', 'int64_t', [VoidPtr]],
  ['cloth_diy_share_code_uid_bytes', Result, [VoidPtr]],
  ['free_cloth_diy_share_code', 'void', [VoidPtr]],
  ['home_build_share_code_from_code_str', VoidPtr, ['string']],
  ['home_build_share_code_server', 'int64_t', [VoidPtr]],
  ['free_home_build_share_code', 'void', [VoidPtr]]
]

const report = { dllPath, abi: null, bound: {}, failed: {}, localInvalidCode: {} }
let requiredOk = true

for (const [name, result, args] of checks) {
  try {
    const fn = lib.func(name, result, args)
    report.bound[name] = true
    if (name === 'abi_version') report.abi = fn()
  } catch (error) {
    report.bound[name] = false
    report.failed[name] = error instanceof Error ? error.message : String(error)
    if (!name.startsWith('cloth_diy') && !name.startsWith('home_build')) requiredOk = false
  }
}

if (report.abi !== 1) {
  report.failed.abi = `ABI 不匹配：${report.abi}（需要 1）`
  requiredOk = false
}

// 用明显非法的文本确认两个本地解析入口在无网络下也能安全返回（应为空句柄）
for (const [kind, fromStr, free] of [
  ['cloth-diy', 'cloth_diy_share_code_from_code_str', 'free_cloth_diy_share_code'],
  ['home-build', 'home_build_share_code_from_code_str', 'free_home_build_share_code']
]) {
  if (!report.bound[fromStr] || !report.bound[free]) {
    report.localInvalidCode[kind] = 'unbound'
    continue
  }
  try {
    const handle = lib.func(fromStr, VoidPtr, ['string'])('probe-invalid-code')
    report.localInvalidCode[kind] = handle ? 'accepted' : 'rejected'
    if (handle) lib.func(free, 'void', [VoidPtr])(handle)
  } catch (error) {
    report.localInvalidCode[kind] = `threw: ${error instanceof Error ? error.message : String(error)}`
  }
}

console.log(JSON.stringify(report, null, 2))
process.exit(requiredOk ? 0 : 1)