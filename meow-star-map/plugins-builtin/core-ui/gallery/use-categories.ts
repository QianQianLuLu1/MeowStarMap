import { useCallback, useEffect, useState } from 'react'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { invoke } from '@shared/plugin-sdk'

export interface CategoriesState {
  categories: CategoryDto[]
  loading: boolean
  error: string | null
  reload(): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 用户分类列表：图库筛选、详情赋值与分类管理页共用；每次挂载/手动刷新重新拉取 */
export function useCategories(): CategoriesState {
  const [categories, setCategories] = useState<CategoryDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    invoke('categories:list', undefined)
      .then((list) => {
        if (cancelled) return
        setCategories(list)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  // @core-change: 和保存结束同一帧锁定旧列表，避免刷新前短暂开放上一次的排序。
  const reload = useCallback(() => {
    setLoading(true)
    setReloadToken((token) => token + 1)
  }, [])

  return { categories, loading, error, reload }
}
