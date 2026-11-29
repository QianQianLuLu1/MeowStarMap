import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

type AsarNode = {
  files?: Record<string, AsarNode>
  size?: number
  offset?: string
  unpacked?: boolean
}

export function parseAsarHeader(buffer: Buffer): {
  files: Record<string, AsarNode>
  dataOffset: number
} {
  if (buffer.length < 16) throw new Error('asar header too short')
  const headerSize = buffer.readUInt32LE(4)
  const jsonSize = buffer.readUInt32LE(12)
  const dataOffset = 8 + headerSize
  if (dataOffset > buffer.length || jsonSize > headerSize - 8)
    throw new Error('invalid asar header size')
  const header = JSON.parse(buffer.subarray(16, 16 + jsonSize).toString('utf8')) as {
    files: Record<string, AsarNode>
  }
  if (!header.files || typeof header.files !== 'object')
    throw new Error('asar header files missing')
  return { files: header.files, dataOffset }
}

function findNode(files: Record<string, AsarNode>, relative: string): AsarNode | undefined {
  return relative
    .split('/')
    .reduce<AsarNode | undefined>((node, part) => node?.files?.[part], { files })
}

function fileNode(node: AsarNode | undefined): node is AsarNode & { size: number; offset: string } {
  return (
    !!node &&
    !node.files &&
    !node.unpacked &&
    Number.isSafeInteger(node.size) &&
    typeof node.offset === 'string'
  )
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function walk(dir: string, prefix = '', fsImpl = fs, pathImpl = path): string[] {
  return fsImpl.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory()
      ? walk(pathImpl.join(dir, entry.name), relative, fsImpl, pathImpl)
      : [relative]
  })
}

export function verifyAsarContent({
  root,
  asarPath,
  fsImpl = fs,
  pathImpl = path
}: {
  root: string
  asarPath: string
  fsImpl?: typeof fs
  pathImpl?: typeof path
}): string[] {
  const errors: string[] = []
  const buffer = fsImpl.readFileSync(asarPath)
  let header: ReturnType<typeof parseAsarHeader>
  try {
    header = parseAsarHeader(buffer)
  } catch (error) {
    return [`asar header invalid: ${(error as Error).message}`]
  }
  const readNode = (relative: string): Buffer | null => {
    const node = findNode(header.files, relative)
    if (!fileNode(node)) return null
    const start = header.dataOffset + Number(node.offset)
    return buffer.subarray(start, start + (node.size ?? 0))
  }
  const pkg = JSON.parse(fsImpl.readFileSync(pathImpl.join(root, 'package.json'), 'utf8')) as {
    version: string
    main: string
  }
  const lock = JSON.parse(
    fsImpl.readFileSync(pathImpl.join(root, 'package-lock.json'), 'utf8')
  ) as {
    version: string
    packages: Record<string, { version?: string }>
  }
  const mock = fsImpl.readFileSync(
    pathImpl.join(root, 'src/renderer/preview/mock/database-mock.ts'),
    'utf8'
  )
  const feed = fsImpl.readFileSync(pathImpl.join(root, 'release/latest.yml'), 'utf8')
  const versions = [
    pkg.version,
    lock.version,
    lock.packages['']?.version,
    mock.match(/getVersion:\s*async\s*\(\)\s*=>\s*'([^']+)'/)?.[1],
    feed.match(/^version:\s*(\S+)/m)?.[1]
  ]
  if (versions.some((version) => version !== pkg.version))
    errors.push(`version declarations mismatch: ${versions.join(', ')}`)
  for (const required of [
    'package.json',
    'LICENSE',
    'THIRD_PARTY_NOTICES',
    pkg.main,
    'dist/main/main/preload.js',
    'dist/main/package.json',
    'dist/renderer/index.html'
  ]) {
    if (!readNode(required)) errors.push(`asar missing ${required}`)
  }
  for (const worker of ['scanner', 'media', 'thumbnail', 'video', 'database', 'decryption']) {
    const required = `dist/main/main/app/${worker}-worker.js`
    if (!readNode(required)) errors.push(`asar missing ${required}`)
  }
  const cjs = readNode('dist/main/package.json')
  if (cjs && JSON.parse(cjs.toString('utf8')).type !== 'commonjs')
    errors.push('dist/main/package.json type must be commonjs')
  const renderer = readNode('dist/renderer/index.html')?.toString('utf8') ?? ''
  for (const match of renderer.matchAll(/<script[^>]+src=["']([^"']+\.js)["']/g)) {
    const relative = `dist/renderer/${match[1].replace(/^\.\//, '').replace(/^\//, '')}`
    if (!readNode(relative)) errors.push(`asar missing ${relative}`)
  }
  for (const relative of walk(pathImpl.join(root, 'dist'), '', fsImpl, pathImpl).map(
    (file) => `dist/${file}`
  )) {
    const packed = readNode(relative)
    if (!packed) errors.push(`asar missing ${relative}`)
    else if (sha256(packed) !== sha256(fsImpl.readFileSync(pathImpl.join(root, relative))))
      errors.push(`asar content mismatch ${relative}`)
  }
  return errors
}
