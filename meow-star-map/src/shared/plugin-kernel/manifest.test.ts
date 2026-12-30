import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  isCoreSlotId,
  parsePluginSettings,
  pluginManifestSchema,
  satisfiesEngine,
  validateManifest,
  validatePluginSettingsDeclaration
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

  it('afterScan 必须是合法 handler 且需要 main.handlers', () => {
    const manifest = validateManifest({
      ...base,
      slots: ['main.handlers'],
      background: { mode: 'service', afterScan: 'auto-decode' }
    })
    expect(manifest.background?.afterScan).toBe('auto-decode')
    expect(() =>
      validateManifest({
        ...base,
        background: { mode: 'service', afterScan: 'auto-decode' }
      })
    ).toThrow('main.handlers')
    expect(() =>
      validateManifest({
        ...base,
        slots: ['main.handlers'],
        background: { mode: 'service', afterScan: 'bad name' }
      })
    ).toThrow('afterScan')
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

describe('settings 声明式设置项', () => {
  const baseManifest = {
    name: 'com.example.settings',
    version: '1.0.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' }
  }

  const items = [
    { type: 'switch', key: 'autoStart', label: '自动开始', default: true },
    {
      type: 'select',
      key: 'mode',
      label: '模式',
      options: [
        { value: 'fast', label: '快速' },
        { value: 'full', label: '完整' }
      ],
      default: 'fast'
    },
    { type: 'text', key: 'prefix', label: '前缀', maxLength: 20 },
    { type: 'number', key: 'limit', label: '上限', default: 10, min: 1, max: 100, step: 1, unit: '张' }
  ]

  it('清单接受 settings 声明并保留原始项供解析', () => {
    const manifest = validateManifest({ ...baseManifest, settings: { title: '示例设置', items } })
    expect(manifest.settings?.title).toBe('示例设置')
    expect(manifest.settings?.items).toHaveLength(4)
  })

  it('解析合法设置项并填充默认值', () => {
    const { declaration, issues } = parsePluginSettings({ items })
    expect(issues).toEqual([])
    expect(declaration?.items).toHaveLength(4)
    expect(declaration?.items[0]).toMatchObject({ type: 'switch', default: true })
    expect(declaration?.items[2]).toMatchObject({ type: 'text', default: '' })
  })

  it('禁止浮窗、更新检查与主题材质类型，丢弃违规项并报告问题', () => {
    const { declaration, issues } = parsePluginSettings({
      items: [
        ...items,
        { type: 'overlay', key: 'popup', label: '浮窗' },
        { type: 'update', key: 'checkUpdate', label: '更新检查' },
        { type: 'theme', key: 'material', label: '材质' },
        { type: 'unknown', key: 'x', label: '未知' }
      ]
    })
    expect(declaration?.items.map((item) => item.key)).toEqual(['autoStart', 'mode', 'prefix', 'limit'])
    expect(issues).toHaveLength(4)
    expect(issues[0]?.message).toContain('不允许声明「overlay」')
    expect(issues[1]?.message).toContain('不允许声明「update」')
    expect(issues[2]?.message).toContain('不允许声明「theme」')
    expect(issues[3]?.message).toContain('类型不受支持')
  })

  it('违规项全部被丢弃时声明为空但仍返回问题', () => {
    const { declaration, issues } = parsePluginSettings({
      items: [{ type: 'appearance', key: 'look', label: '外观' }]
    })
    expect(declaration).toBeNull()
    expect(issues).toHaveLength(1)
  })

  it('拒绝重复 key、非法选项与越界默认值', () => {
    const { declaration, issues } = parsePluginSettings({
      items: [
        { type: 'switch', key: 'dup', label: 'A' },
        { type: 'switch', key: 'dup', label: 'B' },
        {
          type: 'select',
          key: 'mode',
          label: '模式',
          options: [
            { value: 'a', label: 'A' },
            { value: 'a', label: 'A2' }
          ]
        },
        { type: 'select', key: 'pick', label: '选择', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], default: 'c' },
        { type: 'number', key: 'n', label: '数字', default: 5, min: 10, max: 1 }
      ]
    })
    expect(declaration?.items.map((item) => item.key)).toEqual(['dup'])
    expect(issues.map((issue) => issue.message).join('；')).toContain('key 重复')
    expect(issues.map((issue) => issue.message).join('；')).toContain('value 不能重复')
    expect(issues.map((issue) => issue.message).join('；')).toContain('默认值必须是选项之一')
    expect(issues.map((issue) => issue.message).join('；')).toContain('min 不能大于 max')
  })

  it('打包前严格校验：存在违规项直接报错，合法声明通过', () => {
    expect(() => validatePluginSettingsDeclaration(undefined)).not.toThrow()
    expect(validatePluginSettingsDeclaration({ items })?.items).toHaveLength(4)
    expect(() =>
      validatePluginSettingsDeclaration({
        items: [...items, { type: 'updater', key: 'check', label: '更新' }]
      })
    ).toThrow('settings 声明校验失败')
  })

  it('settings 外壳字段 strict 拒绝未知属性', () => {
    expect(() =>
      validateManifest({ ...baseManifest, settings: { items, position: 'float' } })
    ).toThrow()
  })
})

describe('本机 AI 声明', () => {
  const base = {
    name: 'com.example.ai',
    version: '1.0.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' }
  }

  it('ai.tasks 必须与 ai.infer 权限配对且任务不能重复', () => {
    const manifest = validateManifest({
      ...base,
      permissions: ['ai.infer'],
      ai: { tasks: ['segment', 'inpaint'] }
    })
    expect(manifest.ai?.tasks).toEqual(['segment', 'inpaint'])
    expect(() =>
      validateManifest({ ...base, ai: { tasks: ['segment'] } })
    ).toThrow('ai.infer')
    expect(() =>
      validateManifest({ ...base, permissions: ['ai.infer'] })
    ).toThrow('ai.tasks')
    expect(() =>
      validateManifest({
        ...base,
        permissions: ['ai.infer'],
        ai: { tasks: ['segment', 'segment'] }
      })
    ).toThrow('重复')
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
