<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import AppLayout from './components/AppLayout.vue'
import LoginPage from './pages/LoginPage.vue'
import RolesPage from './pages/RolesPage.vue'
import UsersPage from './pages/UsersPage.vue'
import { useAuthStore } from './auth/store'
import type { PageId } from './auth/rbac'

const { status, navGroups, refresh } = useAuthStore()
const page = ref<PageId>('users')

const visiblePages = computed(() =>
  navGroups.value.flatMap((group) => group.items.map((item) => item.id))
)
const currentVisible = computed(() => visiblePages.value.includes(page.value))
const hasMenu = computed(() => visiblePages.value.length > 0)

onMounted(() => {
  void refresh()
})

watch(
  visiblePages,
  (pages) => {
    if (pages.length > 0 && !pages.includes(page.value)) {
      page.value = pages[0]!
    }
  },
  { immediate: true }
)
</script>

<template>
  <div
    v-if="status === 'loading'"
    class="app-loading"
  >
    <el-icon class="is-loading">
      <Loading />
    </el-icon>
    <span>加载中…</span>
  </div>
  <LoginPage v-else-if="status === 'anonymous'" />
  <AppLayout
    v-else
    v-model:page="page"
  >
    <el-empty
      v-if="!hasMenu"
      description="当前账号没有系统管理权限"
    />
    <UsersPage v-else-if="currentVisible && page === 'users'" />
    <RolesPage v-else-if="currentVisible && page === 'roles'" />
  </AppLayout>
</template>

<style scoped>
.app-loading {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: #909399;
}
</style>
