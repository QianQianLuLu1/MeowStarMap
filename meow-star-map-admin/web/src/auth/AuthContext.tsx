import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { api, ApiError, type AdminUser, type MeResponse } from '../api/client'
import { abilityFromRules, type AppAbility } from './rbac'

type AuthStatus = 'loading' | 'anonymous' | 'authenticated'

interface AuthState {
  status: AuthStatus
  user: AdminUser | null
  ability: AppAbility | null
}

interface AuthContextValue extends AuthState {
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: 'loading',
    user: null,
    ability: null
  })

  const refresh = useCallback(async () => {
    try {
      const me = await api.get<MeResponse>('/api/me')
      setState({
        status: 'authenticated',
        user: me.user,
        ability: abilityFromRules(me.rules)
      })
    } catch (err) {
      if (err instanceof ApiError) {
        setState({ status: 'anonymous', user: null, ability: null })
        return
      }
      throw err
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const login = useCallback(
    async (username: string, password: string) => {
      await api.post('/api/login', { username, password })
      await refresh()
    },
    [refresh]
  )

  const logout = useCallback(async () => {
    await api.post('/api/logout')
    setState({ status: 'anonymous', user: null, ability: null })
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, login, logout }),
    [state, login, logout]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}
