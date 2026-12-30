import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'

export interface Profile {
  uid: string
  nickname: string
  level: number | null
  mediaCount: number
}

export function useProfiles() {
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [profiles, setProfiles] = useState<Profile[]>([])

  const reload = useCallback((): void => {
    invoke('profiles:list', undefined)
      .then((result) => {
        setProfiles(result.profiles)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  return { profiles, reload, error, loading }
}
