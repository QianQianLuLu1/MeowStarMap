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
    })
}

// ===== 与 server 契约对齐的类型（第一批手工同步；后续可用 zod→JSON Schema 生成） =====

export interface AdminUser {
  id: string
  username: string
  role: 'admin' | 'operator'
}

export interface MeResponse {
  user: AdminUser
  rules: unknown[]
}

export interface ReportItem {
  id: number
  deviceId: string
  appVersion: string
  platform: string
  kind: string
  payload: string
  receivedAt: number
}

export interface ReportsResponse {
  items: ReportItem[]
  total: number
  page: number
  pageSize: number
}

export interface UserListItem {
  id: string
  username: string
  role: 'admin' | 'operator'
  createdAt: number
}

export interface UsersResponse {
  items: UserListItem[]
}
