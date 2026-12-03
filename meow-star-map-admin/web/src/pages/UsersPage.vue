<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import {
  api,
  ApiError,
  type RoleItem,
  type RolesResponse,
  type UserListItem,
  type UsersResponse
} from '../api/client'
import { useAuthStore } from '../auth/store'
import { formatTime } from '../utils/format'

const { user: me, can } = useAuthStore()
const canAssignRoles = computed(() => can('update', 'User') && can('read', 'Role'))

const loading = ref(false)
const users = ref<UserListItem[]>([])
const roles = ref<RoleItem[]>([])

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback
}

function isSelf(raw: unknown): boolean {
  return me.value?.id === (raw as UserListItem).id
}

function roleLabel(role: RoleItem): string {
  return role.builtin ? `${role.name}（内置）` : role.name
}

async function loadUsers(): Promise<void> {
  loading.value = true
  try {
    const res = await api.get<UsersResponse>('/api/admin/users')
    users.value = res.items
  } catch (err) {
    ElMessage.error(errorMessage(err, '加载用户失败'))
  } finally {
    loading.value = false
  }
}

async function loadRoles(): Promise<void> {
  if (!can('read', 'Role')) return
  try {
    const res = await api.get<RolesResponse>('/api/admin/roles')
    roles.value = res.items
  } catch {
    roles.value = []
  }
}

onMounted(() => {
  void loadUsers()
  void loadRoles()
})

// ===== 新建用户 =====
const createVisible = ref(false)
const createFormRef = ref<FormInstance>()
const creating = ref(false)
const createForm = reactive({ username: '', password: '', roleIds: [] as string[] })

const createRules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { min: 2, max: 32, message: '长度 2-32 位', trigger: 'blur' },
    { pattern: /^[A-Za-z0-9_-]+$/, message: '仅允许字母、数字、下划线与连字符', trigger: 'blur' }
  ],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 8, max: 256, message: '密码至少 8 位', trigger: 'blur' }
  ]
}

function openCreate(): void {
  createForm.username = ''
  createForm.password = ''
  createForm.roleIds = []
  createFormRef.value?.clearValidate()
  createVisible.value = true
}

async function submitCreate(): Promise<void> {
  if (!createFormRef.value) return
  const valid = await createFormRef.value.validate().catch(() => false)
  if (!valid) return
  creating.value = true
  try {
    await api.post('/api/admin/users', {
      username: createForm.username,
      password: createForm.password,
      roleIds: createForm.roleIds
    })
    ElMessage.success('用户已创建')
    createVisible.value = false
    await loadUsers()
  } catch (err) {
    ElMessage.error(errorMessage(err, '创建用户失败'))
  } finally {
    creating.value = false
  }
}

// ===== 分配角色 =====
const assignVisible = ref(false)
const assigning = ref(false)
const assignTarget = ref<UserListItem | null>(null)
const assignRoleIds = ref<string[]>([])

function openAssign(raw: unknown): void {
  const row = raw as UserListItem
  assignTarget.value = row
  assignRoleIds.value = [...row.roleIds]
  assignVisible.value = true
}

async function submitAssign(): Promise<void> {
  if (!assignTarget.value) return
  assigning.value = true
  try {
    await api.put(`/api/admin/users/${assignTarget.value.id}/roles`, {
      roleIds: assignRoleIds.value
    })
    ElMessage.success('角色已更新')
    assignVisible.value = false
    await loadUsers()
  } catch (err) {
    ElMessage.error(errorMessage(err, '分配角色失败'))
  } finally {
    assigning.value = false
  }
}

// ===== 删除用户 =====
async function removeUser(raw: unknown): Promise<void> {
  const row = raw as UserListItem
  try {
    await ElMessageBox.confirm(`确定删除用户「${row.username}」？`, '删除确认', { type: 'warning' })
  } catch {
    return
  }
  try {
    await api.delete(`/api/admin/users/${row.id}`)
    ElMessage.success('用户已删除')
    await loadUsers()
  } catch (err) {
    ElMessage.error(errorMessage(err, '删除用户失败'))
  }
}
</script>

<template>
  <el-card
    shadow="never"
    class="page-card"
  >
    <template #header>
      <div class="page-header">
        <span class="page-title">用户管理</span>
        <div class="page-actions">
          <el-button
            :icon="Refresh"
            :loading="loading"
            @click="loadUsers"
          >
            刷新
          </el-button>
          <el-button
            v-if="can('create', 'User')"
            type="primary"
            :icon="Plus"
            @click="openCreate"
          >
            新建用户
          </el-button>
        </div>
      </div>
    </template>

    <el-table
      v-loading="loading"
      :data="users"
      stripe
      row-key="id"
    >
      <el-table-column
        prop="username"
        label="用户名"
        min-width="160"
      />
      <el-table-column
        label="角色"
        min-width="220"
      >
        <template #default="{ row }">
          <el-tag
            v-for="role in row.roles"
            :key="role"
            size="small"
            class="role-tag"
          >
            {{ role }}
          </el-tag>
          <span
            v-if="row.roles.length === 0"
            class="muted"
          >未分配</span>
        </template>
      </el-table-column>
      <el-table-column
        label="创建时间"
        min-width="180"
      >
        <template #default="{ row }">
          {{ formatTime(row.createdAt) }}
        </template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="220"
        fixed="right"
      >
        <template #default="{ row }">
          <el-button
            v-if="canAssignRoles && !isSelf(row)"
            link
            type="primary"
            @click="openAssign(row)"
          >
            分配角色
          </el-button>
          <el-button
            v-if="can('delete', 'User') && !isSelf(row)"
            link
            type="danger"
            @click="removeUser(row)"
          >
            删除
          </el-button>
          <el-tag
            v-if="isSelf(row)"
            size="small"
            type="info"
          >
            当前账号
          </el-tag>
        </template>
      </el-table-column>
    </el-table>
  </el-card>

  <el-dialog
    v-model="createVisible"
    title="新建用户"
    width="480px"
  >
    <el-form
      ref="createFormRef"
      :model="createForm"
      :rules="createRules"
      label-width="80px"
    >
      <el-form-item
        label="用户名"
        prop="username"
      >
        <el-input
          v-model="createForm.username"
          placeholder="字母、数字、下划线或连字符"
        />
      </el-form-item>
      <el-form-item
        label="密码"
        prop="password"
      >
        <el-input
          v-model="createForm.password"
          type="password"
          show-password
          placeholder="至少 8 位"
        />
      </el-form-item>
      <el-form-item label="角色">
        <el-select
          v-model="createForm.roleIds"
          multiple
          placeholder="选择角色（可多选）"
          style="width: 100%"
        >
          <el-option
            v-for="role in roles"
            :key="role.id"
            :label="roleLabel(role)"
            :value="role.id"
          />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="createVisible = false">
        取消
      </el-button>
      <el-button
        type="primary"
        :loading="creating"
        @click="submitCreate"
      >
        创建
      </el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="assignVisible"
    title="分配角色"
    width="480px"
  >
    <p class="muted">
      目标用户：{{ assignTarget?.username }}
    </p>
    <el-select
      v-model="assignRoleIds"
      multiple
      placeholder="选择角色（可多选）"
      style="width: 100%"
    >
      <el-option
        v-for="role in roles"
        :key="role.id"
        :label="roleLabel(role)"
        :value="role.id"
      />
    </el-select>
    <template #footer>
      <el-button @click="assignVisible = false">
        取消
      </el-button>
      <el-button
        type="primary"
        :loading="assigning"
        @click="submitAssign"
      >
        保存
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.page-card {
  border-radius: 6px;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.page-title {
  font-size: 16px;
  font-weight: 600;
}

.page-actions {
  display: flex;
  gap: 8px;
}

.role-tag {
  margin-right: 6px;
}

.muted {
  color: #909399;
}
</style>
