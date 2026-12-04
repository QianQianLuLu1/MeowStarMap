export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string>) }
  if (init?.body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(path, { ...init, headers })
  const body =
    res.status === 204
      ? null
      : await res.json().catch(() => null)
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error
    throw new ApiError(res.status, err?.code ?? 'UNKNOWN', err?.message ?? `HTTP ${res.status}`)
  }
  return body as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, payload?: unknown) =>
    request<T>(path, {
      method: 'POST',
      body: payload === undefined ? undefined : JSON.stringify(payload)
    }),
  put: <T>(path: string, payload?: unknown) =>
    request<T>(path, {
      method: 'PUT',
      body: payload === undefined ? undefined : JSON.stringify(payload)
    }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' })
}

// ===== 与 server 契约对齐的类型（第一批手工同步；后续可用 zod→JSON Schema 生成） =====

export type Action = 'manage' | 'read' | 'create' | 'update' | 'delete'
export type Subject = 'Report' | 'Metrics' | 'User' | 'Role' | 'all'

export interface AdminUser {
  id: string
  username: string
  roles: string[]
}

export interface MeResponse {
  user: AdminUser
  rules: unknown[]
}

export interface PermissionRule {
  action: Action
  subject: Subject
}

export interface UserListItem {
  id: string
  username: string
  roles: string[]
  roleIds: string[]
  createdAt: number
}

export interface UsersResponse {
  items: UserListItem[]
}

export interface RoleItem {
  id: string
  name: string
  description: string
  builtin: boolean
  permissions: PermissionRule[]
  createdAt: number
}

export interface RolesResponse {
  items: RoleItem[]
}

export interface PermissionGroup {
  subject: string
  label: string
  actions: Array<{ action: string; label: string }>
}

export interface PermissionsResponse {
  items: PermissionGroup[]
}

/** 近七日 DAU 趋势点 */
export interface MetricsDayPoint {
  day: string
  dau: number
}

export interface MetricsToday {
  day: string
  dau: number
  installs: number
  uninstalls: number
  failures: number
  netInstalls: number
}

export interface MetricsWindow {
  installs: number
  uninstalls: number
  failures: number
  netInstalls: number
  uniqueDevices: number
  latestVersion: string
  latestVersionDevices: number
  latestVersionRate: number
  uninstallRate: number
  installFailureRate: number
}

/** 大屏接口（固定近七日窗口 + 今日实时块） */
export interface MetricsOverviewResponse {
  range: { from: string; to: string; days: number }
  series: MetricsDayPoint[]
  today: MetricsToday
  window: MetricsWindow
  asOf: string
}

/** 看板逐日计数：dau 为同设备同日去重后的客户端日活，安装/卸载/异常每次动作各计一次 */
export interface MetricsDayPoint {
  day: string
  dau: number
  installs: number
  uninstalls: number
  failures: number
}

export interface MetricsResponse {
  range: { days: number; from: string; to: string }
  /** 已由服务端补齐空白天，长度 = days，按日期升序 */
  series: MetricsDayPoint[]
  totals: {
    /** 活跃人日（各天去重后的日活之和） */
    activeDeviceDays: number
    /** 窗口内去重设备数 */
    uniqueDevices: number
    installs: number
    uninstalls: number
    failures: number
    /** 净增安装 = installs - uninstalls */
    netInstalls: number
  }
}
