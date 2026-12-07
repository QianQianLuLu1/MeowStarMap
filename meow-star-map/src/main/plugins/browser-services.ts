export interface BrowserServiceDescriptor {
  plugin: string
  version: string
  title: string
  /** 本机浏览器服务根地址，例如 https://127.0.0.1:27125 */
  url: string
  transports: string[]
  origins: string[]
  /** 明确声明鉴权由插件负责，发现接口不下发 token */
  auth: 'plugin'
}

/**
 * 浏览器服务注册表：宿主侧发现 endpoint 的唯一数据源。
 * 只保存当前运行的服务；发现接口不包含 token/密钥。
 */
export class BrowserServiceRegistry {
  private readonly services = new Map<string, BrowserServiceDescriptor>()
  private readonly listeners = new Set<() => void>()

  register(service: BrowserServiceDescriptor): void {
    this.services.set(service.plugin, service)
    this.emit()
  }

  unregister(plugin: string): void {
    if (this.services.delete(plugin)) this.emit()
  }

  list(): BrowserServiceDescriptor[] {
    return [...this.services.values()]
  }

  origins(): string[] {
    return [...new Set(this.list().flatMap((service) => service.origins))]
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}
