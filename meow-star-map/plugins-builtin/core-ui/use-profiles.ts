import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'

export interface Profile {
  uid: string
  nickname: string
  mediaCount: number
}

export function useProfiles(): { profiles: Profile[]; reload: () => void } {
  const [profiles, setProfiles] = useState<Profile[]>([])

  const reload = useCallback((): void => {
    invoke('profiles:list', undefined)
      .then((result) => setProfiles(result.profiles))
      .catch(() => {})
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  return { profiles, reload }
}
