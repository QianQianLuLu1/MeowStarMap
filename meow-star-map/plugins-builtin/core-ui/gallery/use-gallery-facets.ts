import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'

export interface GalleryFacets {
  accounts: string[]
  scenes: string[]
  outfits: string[]
}

const EMPTY: GalleryFacets = { accounts: [], scenes: [], outfits: [] }

/** 工具栏筛选候选：首次加载 + 媒体变更时刷新 */
export function useGalleryFacets(): GalleryFacets {
  const [facets, setFacets] = useState<GalleryFacets>(EMPTY)

  const load = useCallback((): void => {
    invoke('media:facets', undefined)
      .then(setFacets)
      .catch(() => {
        // 候选加载失败不影响主列表
      })
  }, [])

  useEffect(() => {
    load()
    const off = window.msm.on('media:updated', () => load())
    return off
  }, [load])

  return facets
}
