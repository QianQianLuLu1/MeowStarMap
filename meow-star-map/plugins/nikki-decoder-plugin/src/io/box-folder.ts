// CLI only. The registered background handlers never receive or resolve arbitrary paths.
import { constants } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink,
  writeFile
} from 'node:fs/promises'
import path from 'node:path'
import { LIMITS } from '../contract'
import {
  mergeParamBoxes,
  readManifest,
  validateBox,
  writeManifest,
  type ParamBox
} from './parambox'

type Folder = { directory: string; box: ParamBox }
export type BoxAction = 'box-unpack' | 'box-pack' | 'box-merge'

async function exists(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function inside(root: string, child: string) {
  const relative = path.relative(root, child)
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

async function folder(source: string, json: boolean): Promise<Folder> {
  let directory = await realpath(source)
  const filename = json ? 'box.json' : 'manifest'
  if (!json && !(await exists(path.join(directory, filename)))) {
    const nested = path.join(directory, 'ParamBox')
    ensure((await lstat(nested)).isDirectory(), '未找到 ParamBox 目录')
    directory = await realpath(nested)
  }
  const target = path.join(directory, filename)
  const file = await lstat(target)
  ensure(file.isFile() && file.size <= LIMITS.maxNativeBytes, '清单无效、过大或为链接')
  const data = await readFile(target)
  const box = json ? validateBox(JSON.parse(data.toString('utf8'))) : readManifest(data, true)
  return { directory, box }
}

async function coverPath(dir: string, id: string) {
  ensure(!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id), '封面标识无效')
  const images = path.join(dir, 'image')
  const entry = await exists(images)
  if (!entry) return null
  ensure(entry.isDirectory() && !entry.isSymbolicLink(), '封面目录必须为本地普通目录')
  const file = path.join(images, id + '.png')
  const meta = await exists(file)
  if (!meta) return null
  ensure(
    meta.isFile() && !meta.isSymbolicLink() && inside(dir, await realpath(file)),
    '封面文件引用越界或为链接'
  )
  return file
}

export async function transferBox(action: BoxAction, inputs: string[], output: string) {
  ensure(inputs.length === (action === 'box-merge' ? 2 : 1) && output, '备份命令参数数量不正确')
  const sources = await Promise.all(inputs.map((dir) => folder(dir, action === 'box-pack')))
  const dest = path.resolve(output)
  const parent = await realpath(path.dirname(dest))
  const target = path.join(parent, path.basename(dest))
  ensure(!(await exists(target)), '输出目录已经存在，请指定新目录')
  ensure(
    sources.every((source) => !inside(source.directory, target)),
    '输出目录不能位于源目录内'
  )
  const first = sources[0],
    second = sources[1]
  const box = second ? mergeParamBoxes(first.box, second.box) : first.box
  const originals = new Set(first.box.items)
  const images = new Map<string, string>()
  const missing = new Set<string>()
  for (const item of box.items) {
    if (!item.image) continue
    const id = item.image
    const preferred = originals.has(item) ? first : second
    const other = preferred === first ? second : first
    let file = await coverPath(preferred.directory, id)
    if (!file && other) file = await coverPath(other.directory, id)
    if (file) images.set(id, file)
    else missing.add(id)
  }
  const unpack = action === 'box-unpack'
  const bytes = unpack ? Buffer.from(JSON.stringify(box)) : writeManifest(box, true)
  ensure(bytes.byteLength <= LIMITS.maxNativeBytes, '展开后的清单过大')
  const staging = await mkdtemp(path.join(parent, '.nikki-params-'))
  const imageDir = path.join(staging, 'image')
  const created: string[] = []
  try {
    await mkdir(imageDir)
    const manifest = path.join(staging, unpack ? 'box.json' : 'manifest')
    await writeFile(manifest, bytes, { flag: 'wx', mode: 0o600 })
    created.push(manifest)
    for (const [id, source] of images) {
      const dest = path.join(imageDir, id + '.png')
      await copyFile(source, dest, constants.COPYFILE_EXCL)
      created.push(dest)
    }
    ensure(!(await exists(target)), '输出目录已经存在')
    await rename(staging, target)
  } catch (error) {
    for (const file of created) await unlink(file).catch(() => {})
    await rmdir(imageDir).catch(() => {})
    await rmdir(staging).catch(() => {})
    throw error
  }
  return {
    items: box.items.length,
    sets: box.sets.length,
    tags: box.tags.length,
    images: images.size,
    missingImages: missing.size,
    status: missing.size ? 'partial' : 'ok'
  }
}
