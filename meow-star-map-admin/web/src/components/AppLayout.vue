<script setup lang="ts">
import { computed } from 'vue'
import { SwitchButton, User } from '@element-plus/icons-vue'
import { useAuthStore } from '../auth/store'
import type { PageId } from '../auth/rbac'

const props = defineProps<{ page: PageId }>()
const emit = defineEmits<{ (e: 'update:page', page: PageId): void }>()

const { user, homeItem, navGroups, logout } = useAuthStore()

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  operator: '运营（只读）'
}

function roleLabel(name: string): string {
  return ROLE_LABEL[name] ?? name
}

function onSelect(index: string): void {
  emit('update:page', index as PageId)
}

function onCommand(command: string): void {
  if (command === 'logout') void logout()
}

const currentTitle = computed(
  () =>
    [...(homeItem.value ? [homeItem.value] : []), ...navGroups.value.flatMap((group) => group.items)]
      .find((item) => item.id === props.page)?.label ?? ''
)
</script>

<template>
  <el-container class="layout">
    <el-aside
      width="220px"
      class="layout-aside"
    >
      <div class="layout-logo">
        喵星图 · 管理控制台
      </div>
      <el-menu
        :default-active="page"
        class="layout-menu"
        @select="onSelect"
      >
        <el-menu-item
          v-if="homeItem"
          :index="homeItem.id"
        >
          {{ homeItem.label }}
        </el-menu-item>
        <el-sub-menu
          v-for="group in navGroups"
          :key="group.title"
          :index="group.title"
        >
          <template #title>
            <span>{{ group.title }}</span>
          </template>
          <el-menu-item
            v-for="item in group.items"
            :key="item.id"
            :index="item.id"
          >
            {{ item.label }}
          </el-menu-item>
        </el-sub-menu>
      </el-menu>
    </el-aside>

    <el-container>
      <el-header class="layout-header">
        <div class="layout-header-title">
          {{ currentTitle }}
        </div>
        <el-dropdown
          trigger="click"
          @command="onCommand"
        >
          <span class="layout-user">
            <el-icon><User /></el-icon>
            <span>{{ user?.username }}</span>
            <el-tag
              v-for="role in user?.roles"
              :key="role"
              size="small"
              type="info"
            >
              {{ roleLabel(role) }}
            </el-tag>
          </span>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item
                command="logout"
                :icon="SwitchButton"
              >
                退出登录
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </el-header>

      <el-main class="layout-main">
        <slot />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.layout {
  height: 100%;
}

.layout-aside {
  background: #001529;
}

.layout-logo {
  display: flex;
  height: 56px;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 1px;
  border-bottom: 1px solid rgb(255 255 255 / 8%);
}

.layout-menu {
  border-right: none;
  background: transparent;
  --el-menu-bg-color: transparent;
  --el-menu-text-color: rgb(255 255 255 / 72%);
  --el-menu-hover-bg-color: rgb(255 255 255 / 8%);
  --el-menu-active-color: #fff;
}

.layout-header {
  display: flex;
  height: 56px;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  background: #fff;
  border-bottom: 1px solid #e4e7ed;
}

.layout-header-title {
  font-size: 15px;
  font-weight: 600;
}

.layout-user {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #303133;
  cursor: pointer;
  outline: none;
}

.layout-main {
  padding: 16px;
  background: #f0f2f5;
}
</style>
