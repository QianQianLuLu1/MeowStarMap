import { computed, ref, shallowRef } from 'vue'
import { api, ApiError, type AdminUser, type MeResponse } from '../api/client'
import {
  abilityFromRules,
  visibleHomeItem,
  visibleNavGroups,
  type Actions,
  type AppAbility,
  type Subjects
} from './rbac'

const status = ref<'loading' | 'anonymous' | 'authenticated'>('loading')
const user = ref<AdminUser | null>(null)
// CASL 能力是类实例，深层 ref 解包会破坏其类型，必须用 shallowRef
const ability = shallowRef<AppAbility | null>(null)
const homeItem = computed(() => (ability.value ? visibleHomeItem(ability.value) : null))
const navGroups = computed(() => (ability.value ? visibleNavGroups(ability.value) : []))

function can(action: Actions, subject: Subjects): boolean {
  return ability.value ? ability.value.can(action, subject) : false
}

async function refresh(): Promise<void> {
  try {
    const me = await api.get<MeResponse>('/api/me')
    user.value = me.user
    ability.value = abilityFromRules(me.rules)
    status.value = 'authenticated'
  } catch (err) {
    if (err instanceof ApiError) {
      user.value = null
      ability.value = null
      status.value = 'anonymous'
      return
    }
    throw err
  }
}

async function login(username: string, password: string): Promise<void> {
  await api.post('/api/login', { username, password })
  await refresh()
}

async function logout(): Promise<void> {
  await api.post('/api/logout')
  user.value = null
  ability.value = null
  status.value = 'anonymous'
}

export function useAuthStore() {
  return { status, user, ability, homeItem, navGroups, can, refresh, login, logout }
}
