import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'

export interface ImportRootEntry {
  rootPath: string
  enabled: boolean
}

export interface ImportRootsState {
  roots: ImportRootEntry[]
  loading: boolean
  error: string | null
  reload(): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useImportRoots(): ImportRootsState {
  const [roots, setRoots] = useState<ImportRootEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    invoke('import:list-roots', undefined)
      .then((result) => {
        if (cancelled) return
        setRoots(result.roots)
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

  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  return { roots, loading, error, reload }
}
