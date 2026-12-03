const CORE_CAPABILITIES = ['扫描', '浏览', '导入', '删除', '收藏', '回收站', '分类']

export function GalleryPage() {
  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">图库</h1>
        <p className="mt-1 text-sm text-neutral-400">框架占位页：核心能力随模块迁移逐步接入。</p>
      </header>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
        {CORE_CAPABILITIES.map((name) => (
          <div key={name} className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
            <div className="text-sm font-medium">{name}</div>
            <div className="mt-2 text-xs text-neutral-500">待迁移</div>
          </div>
        ))}
      </div>
    </section>
  )
}
