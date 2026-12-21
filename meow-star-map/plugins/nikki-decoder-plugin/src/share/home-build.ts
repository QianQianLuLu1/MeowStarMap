export type HomeBuildLocalResult =
  | { accepted: true; server: number | null }
  | { accepted: false }

export interface HomeBuildLocalApi {
  homeBuildFromCodeStr(code: string): unknown
  homeBuildServer(handle: unknown): number
  freeHomeBuild(handle: unknown): void
}

/** 家园码本地字段解析（只用 DLL 本地函数，绝不联网）；句柄必释放 */
export function parseHomeBuildLocal(api: HomeBuildLocalApi, code: string): HomeBuildLocalResult {
  const handle = api.homeBuildFromCodeStr(code)
  if (!handle) return { accepted: false }
  try {
    const rawServer = api.homeBuildServer(handle)
    const server =
      typeof rawServer === 'number' && Number.isFinite(rawServer) && rawServer > 0 ? rawServer : null
    return { accepted: true, server }
  } finally {
    api.freeHomeBuild(handle)
  }
}