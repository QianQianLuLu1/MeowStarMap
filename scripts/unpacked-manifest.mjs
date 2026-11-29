import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const CHUNK = 1024 * 1024

export function computeUnpackedManifest(root) {
  const hash = createHash('sha256')
  let fileCount = 0
  let totalSize = 0
  const buffer = Buffer.allocUnsafe(CHUNK)

  const walk = (dir, prefix = '') => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      hash.update(relative)
      hash.update('\0')
      if (entry.isDirectory()) {
        walk(full, relative)
        continue
      }
      if (!entry.isFile()) continue
      const stat = fs.statSync(full)
      hash.update(String(stat.size))
      hash.update('\0')
      const handle = fs.openSync(full, 'r')
      try {
        let position = 0
        while (position < stat.size) {
          const read = fs.readSync(
            handle,
            buffer,
            0,
            Math.min(buffer.length, stat.size - position),
            position
          )
          if (read <= 0) throw new Error(`short read while hashing ${full}`)
          hash.update(buffer.subarray(0, read))
          position += read
        }
      } finally {
        fs.closeSync(handle)
      }
      fileCount += 1
      totalSize += stat.size
    }
  }

  walk(root)
  return {
    unpackedTreeSha256: hash.digest('hex'),
    unpackedFileCount: fileCount,
    unpackedSize: totalSize
  }
}
