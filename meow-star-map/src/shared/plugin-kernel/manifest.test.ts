import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  isCoreSlotId,
  pluginManifestSchema,
  satisfiesEngine,
  validateManifest
} from './manifest'

describe('validateManifest', () => {
  const valid = {
    name: 'meow-star-map.core-ui',
    version: '0.1.0',
    kind: 'core-ui',
    type: 'renderer',
    engines: { meowStarMap: '^0.1.0' },
    slots: ['page', 'sidebar.entry']
  }

  it('接受合法清单并填充默认值', () => {
    const manifest = validateManifest(valid)
    expect(manifest.slots).toEqual(['page', 'sidebar.entry'])
    expect(manifest.permissions).toEqual([])
  })

  it('拒绝非法插件名', () => {
    expect(() => validateManifest({ ...valid, name: 'Bad_Name' })).toThrow()
    expect(() => validateManifest({ ...valid, name: 'ab' })).toThrow()
  })

  it('拒绝非 x.y.z 版本', () => {
    expect(() => validateManifest({ ...valid, version: '1.0' })).toThrow()
  })

  it('接受预留签名字段（v0.1 仅保留不校验）', () => {
    const manifest = validateManifest({
      ...valid,
      signatures: { author: 'author-sig', marketplace: 'market-sig' }
    })
    expect(manifest.signatures).toEqual({ author: 'author-sig', marketplace: 'market-sig' })
  })

  it('拒绝非法签名字段', () => {
    expect(() => validateManifest({ ...valid, signatures: { author: 1 } })).toThrow()
    expect(() => validateManifest({ ...valid, signatures: { extra: 'x' } })).toThrow()
    expect(() => validateManifest({ ...valid, signatures: 'sig' })).toThrow()
  })

  it('接受可选仓库地址并校验 URL', () => {
    const manifest = validateManifest({
      ...valid,
      repository: 'https://github.com/example/meow-star-map-plugin'
    })
    expect(manifest.repository).toBe('https://github.com/example/meow-star-map-plugin')
    expect(() => validateManifest({ ...valid, repository: 'not-a-url' })).toThrow()
  })

  it('拒绝未知字段（strict）', () => {
    expect(() => validateManifest({ ...valid, extra: true })).toThrow()
  })

  it('拒绝非法插槽', () => {
    expect(() => validateManifest({ ...valid, slots: ['page', 'not-a-slot'] })).toThrow()
  })

  it('拒绝非法引擎约束形式', () => {
    expect(() => validateManifest({ ...valid, engines: { meowStarMap: '>=0.1.0' } })).toThrow()
  })

  it('schema 可复用（parse 不修改入参）', () => {
    const copy = { ...valid, slots: [...valid.slots] }
    pluginManifestSchema.parse(copy)
    expect(copy).toEqual(valid)
  })
})

describe('listeners', () => {
  const base = {
    name: 'meow-star-map.web-provider',
    version: '1.0.0',
    kind: 'extension',
    type: 'hybrid',
    engines: { meowStarMap: '^3.0.0' },
    permissions: ['net.listen'],
    background: {}
  }

  it('接受 Listener 声明并填充默认值', () => {
    const manifest = validateManifest({
      ...base,
      listeners: [{ id: 'web', tls: 'browser', port: 27125 }]
    })
    expect(manifest.listeners[0]).toMatchObject({
      id: 'web',
      transport: 'https',
      tls: 'browser',
      strictPort: false,
      origins: [],
      discoverable: true
    })
  })

  it('拒绝重复 id、重复端口、缺失 net.listen 与非法 Origin', () => {
    expect(() =>
      validateManifest({
        ...base,
        listeners: [{ id: 'web' }, { id: 'web' }]
      })
    ).toThrow('id 不能重复')
    expect(() =>
      validateManifest({
        ...base,
        listeners: [{ id: 'a', port: 27125 }, { id: 'b', port: 27125 }]
      })
    ).toThrow('端口不能重复')
    expect(() =>
      validateManifest({
        ...base,
        permissions: [],
        listeners: [{ id: 'web' }]
      })
    ).toThrow('net.listen')
    expect(() =>
      validateManifest({
        ...base,
        listeners: [{ id: 'web', origins: ['https://site.example/path'] }]
      })
    ).toThrow('Origin')
  })
})

describe('background', () => {
  const base = {
    name: 'meow-star-map.sync-plugin',
    version: '0.1.0',
    kind: 'extension',
    type: 'hybrid',
    engines: { meowStarMap: '^3.0.0' },
    slots: []
  }

  it('hybrid 接受后台入口并填充默认 mode', () => {
    const manifest = validateManifest({ ...base, background: {} })
    expect(manifest.background).toEqual({ entry: 'background.js', mode: 'service' })
  })

  it('hybrid 缺少 background 时拒绝', () => {
    expect(() => validateManifest(base)).toThrow()
  })

  it('renderer 声明 background 时拒绝', () => {
    expect(() =>
      validateManifest({ ...base, type: 'renderer', background: { entry: 'background.js' } })
    ).toThrow()
  })

  it('main-process 必须声明 background 且可声明 main.handlers', () => {
    expect(() => validateManifest({ ...base, type: 'main-process' })).toThrow(
      'main-process 插件必须声明 background'
    )
    const manifest = validateManifest({
      ...base,
      type: 'main-process',
      slots: ['main.handlers'],
      background: { entry: 'background.js', mode: 'service' }
    })
    expect(manifest.type).toBe('main-process')
  })

  it('renderer 声明 main.handlers 时拒绝', () => {
    expect(() =>
      validateManifest({ ...base, type: 'renderer', slots: ['main.handlers'] })
    ).toThrow('main.handlers 需要后台入口')
  })

  it('scheduled 模式接受调度间隔', () => {
    const manifest = validateManifest({
      ...base,
      background: { mode: 'scheduled', schedule: { intervalMinutes: 15 } }
    })
    expect(manifest.background?.schedule).toEqual({ intervalMinutes: 15 })
  })

  it('非 scheduled 模式声明 schedule 时拒绝', () => {
    expect(() =>
      validateManifest({
        ...base,
        background: { mode: 'service', schedule: { intervalMinutes: 15 } }
      })
    ).toThrow()
  })

  it('on-demand 接受仅 handler 的后台声明', () => {
    const manifest = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'on-demand' }
    })
    expect(manifest.background?.mode).toBe('on-demand')
  })

  it('on-demand 必须声明 main.handlers，且不支持监听与 protocol', () => {
    expect(() =>
      validateManifest({
        ...base,
        background: { mode: 'on-demand' }
      })
    ).toThrow('main.handlers')
    expect(() =>
      validateManifest({
        ...base,
        slots: ['main.handlers'],
        permissions: ['net.listen'],
        listeners: [{ id: 'web' }],
        background: { mode: 'on-demand' }
      })
    ).toThrow('入站监听')
    expect(() =>
      validateManifest({
        ...base,
        slots: ['main.handlers'],
        background: { mode: 'on-demand', protocol: 'NikkiSync v1' }
      })
    ).toThrow('protocol')
  })
})

describe('network', () => {
  const base = {
    name: 'meow-star-map.share-plugin',
    version: '0.1.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^0.1.0' },
    slots: []
  }
  const withNetwork = (network: unknown, permissions: string[] = ['net.request']) =>
    validateManifest({ ...base, permissions, network })

  it('接受固定域名并填充默认方法', () => {
    const manifest = withNetwork({ hosts: ['api.example.com'] })
    expect(manifest.network).toMatchObject({
      hosts: ['api.example.com'],
      methods: ['GET']
    })
  })

  it('接受仅用户端点', () => {
    const manifest = withNetwork({
      userEndpoint: { label: 'WebDAV 地址', methods: ['PROPFIND', 'PUT'] }
    })
    expect(manifest.network?.userEndpoint?.label).toBe('WebDAV 地址')
  })

  it('拒绝 network 缺少 net.request 权限', () => {
    expect(() => withNetwork({ hosts: ['api.example.com'] }, [])).toThrow()
  })

  it('拒绝 net.request 权限缺少 network 声明', () => {
    expect(() => validateManifest({ ...base, permissions: ['net.request'] })).toThrow()
  })

  it('拒绝 IP、协议、路径与 localhost 域名', () => {
    for (const host of ['1.2.3.4', 'https://api.example.com', 'localhost', 'api.example.com/x']) {
      expect(() => withNetwork({ hosts: [host] })).toThrow()
    }
  })
})

describe('updateProviders', () => {
  const base = {
    name: 'meow-star-map.custom-source',
    version: '0.1.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^0.1.0' },
    slots: []
  }
  const withProviders = (updateProviders: unknown) =>
    validateManifest({ ...base, updateProviders })

  it('接受固定 feedUrl，configurable 默认 false', () => {
    const manifest = withProviders([
      { id: 'github', label: 'GitHub', feedUrl: 'https://example.com/latest.yml' }
    ])
    expect(manifest.updateProviders?.[0]).toMatchObject({
      id: 'github',
      feedUrl: 'https://example.com/latest.yml',
      configurable: false
    })
  })

  it('允许 configurable 源不声明地址', () => {
    const manifest = withProviders([{ id: 'custom', label: '自定义', configurable: true }])
    expect(manifest.updateProviders?.[0]).toMatchObject({ id: 'custom', configurable: true })
  })

  it('既无 feedUrl 又非 configurable 时拒绝', () => {
    expect(() => withProviders([{ id: 'custom', label: '自定义' }])).toThrow()
  })

  it('拒绝 http 地址与内置 id', () => {
    expect(() =>
      withProviders([{ id: 'github', label: 'GitHub', feedUrl: 'http://example.com/latest.yml' }])
    ).toThrow()
    expect(() =>
      withProviders([{ id: 'atomgit', label: '冒名', configurable: true }])
    ).toThrow()
  })
})

describe('satisfiesEngine', () => {
  it('^ 约束：同主版本且不低于', () => {
    expect(satisfiesEngine('^0.1.0', '0.1.0')).toBe(true)
    expect(satisfiesEngine('^0.1.0', '0.1.5')).toBe(true)
    expect(satisfiesEngine('^0.1.0', '0.2.0')).toBe(false)
    expect(satisfiesEngine('^1.2.3', '1.3.0')).toBe(true)
    expect(satisfiesEngine('^1.2.3', '2.0.0')).toBe(false)
  })

  it('^0.x 按 semver 锁次版本', () => {
    expect(satisfiesEngine('^0.2.0', '0.2.5')).toBe(true)
    expect(satisfiesEngine('^0.2.0', '0.3.0')).toBe(false)
    expect(satisfiesEngine('^0.0.3', '0.0.3')).toBe(true)
    expect(satisfiesEngine('^0.0.3', '0.0.4')).toBe(false)
  })

  it('精确约束：完全相等', () => {
    expect(satisfiesEngine('1.2.3', '1.2.3')).toBe(true)
    expect(satisfiesEngine('1.2.3', '1.2.4')).toBe(false)
  })

  it('应用版本带预发布/构建元数据时按数值部分比较', () => {
    expect(satisfiesEngine('^3.0.0', '3.0.0-beta2')).toBe(true)
    expect(satisfiesEngine('^3.0.0', '3.0.0-rc.1+build.7')).toBe(true)
    expect(satisfiesEngine('^3.1.0', '3.0.0-beta2')).toBe(false)
  })
})

describe('isCoreSlotId', () => {
  it('识别 core: 前缀', () => {
    expect(isCoreSlotId('core:gallery')).toBe(true)
    expect(isCoreSlotId('extension:demo')).toBe(false)
  })
})

describe('插件开发示例工程', () => {
  it('hello-plugin 清单通过严格校验，且覆盖页面/图库视图', () => {
    const file = fileURLToPath(
      new URL('../../../plugins/hello-plugin/manifest.json', import.meta.url)
    )
    const manifest = validateManifest(JSON.parse(readFileSync(file, 'utf8')))
    expect(manifest.name).toBe('com.example.hello')
    expect(manifest.kind).toBe('extension')
    expect(manifest.slots).toEqual(['page', 'gallery.view'])
  })
})
