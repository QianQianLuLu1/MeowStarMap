<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import {
  api,
  ApiError,
  type Action,
  type PermissionGroup,
  type PermissionRule,
  type PermissionsResponse,
  type RoleItem,
  type RolesResponse,
  type Subject
} from '../api/client'
import { useAuthStore } from '../auth/store'
import { formatTime } from '../utils/format'

const { can } = useAuthStore()

const loading = ref(false)
const roles = ref<RoleItem[]>([])
const catalog = ref<PermissionGroup[]>([])

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback
}

const permissionLabels = computed(() => {
  const map = new Map<string, string>()
  for (const group of catalog.value) {
    for (const entry of group.actions) {
      map.set(`${group.subject}:${entry.action}`, `${group.label}·${entry.label}`)
    }
  }
  map.set('all:manage', '全部权限')
  return map
})

function permissionLabel(rule: PermissionRule): string {
  return permissionLabels.value.get(`${rule.subject}:${rule.action}`) ?? `${rule.subject}:${rule.action}`
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const [rolesRes, catalogRes] = await Promise.all([
      api.get<RolesResponse>('/api/admin/roles'),
      api.get<PermissionsResponse>('/api/admin/permissions')
    ])
    roles.value = rolesRes.items
    catalog.value = catalogRes.items
    for (const group of catalog.value) {
      if (!(group.subject in selection)) selection[group.subject] = []
    }
  } catch (err) {
    ElMessage.error(errorMessage(err, '加载角色失败'))
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void load()
})

// ===== 新建 / 编辑角色 =====
const dialogVisible = ref(false)
const saving = ref(false)
const editing = ref<RoleItem | null>(null)
const formRef = ref<FormInstance>()
const form = reactive({ name: '', description: '' })
const selection = reactive<Record<string, string[]>>({})

const formRules: FormRules = {
  name: [
    { required: true, message: '请输入角色标识', trigger: 'blur' },
    {
      pattern: /^[a-z][a-z0-9-]{1,31}$/,
      message: '小写字母开头，仅含小写字母、数字与连字符，长度 2-32',
      trigger: 'blur'
    }
  ]
}

function resetSelection(permissions: PermissionRule[] = []): void {
  for (const key of Object.keys(selection)) delete selection[key]
  for (const group of catalog.value) {
    selection[group.subject] = permissions
      .filter((entry) => entry.subject === group.subject)
      .map((entry) => entry.action)
  }
}

function openCreate(): void {
  editing.value = null
  form.name = ''
  form.description = ''
  resetSelection()
  formRef.value?.clearValidate()
  dialogVisible.value = true
}

function openEdit(raw: unknown): void {
  const role = raw as RoleItem
  editing.value = role
  form.name = role.name
  form.description = role.description
  resetSelection(role.permissions)
  formRef.value?.clearValidate()
  dialogVisible.value = true
}

function collectPermissions(): PermissionRule[] {
  const result: PermissionRule[] = []
  for (const group of catalog.value) {
    for (const action of selection[group.subject] ?? []) {
      result.push({ action: action as Action, subject: group.subject as Subject })
    }
  }
  return result
}

async function submit(): Promise<void> {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  saving.value = true
  try {
    const permissions = collectPermissions()
    if (editing.value) {
      await api.put(`/api/admin/roles/${editing.value.id}`, {
        description: form.description,
        permissions
      })
      ElMessage.success('角色已更新')
    } else {
      await api.post('/api/admin/roles', {
        name: form.name,
        description: form.description,
        permissions
      })
      ElMessage.success('角色已创建')
    }
    dialogVisible.value = false
    await load()
  } catch (err) {
    ElMessage.error(errorMessage(err, '保存角色失败'))
  } finally {
    saving.value = false
  }
}

async function removeRole(raw: unknown): Promise<void> {
  const role = raw as RoleItem
  try {
    await ElMessageBox.confirm(`确定删除角色「${role.name}」？`, '删除确认', { type: 'warning' })
  } catch {
    return
  }
  try {
    await api.delete(`/api/admin/roles/${role.id}`)
    ElMessage.success('角色已删除')
    await load()
  } catch (err) {
    ElMessage.error(errorMessage(err, '删除角色失败'))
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
        <span class="page-title">角色权限</span>
        <div class="page-actions">
          <el-button
            :icon="Refresh"
            :loading="loading"
            @click="load"
          >
            刷新
          </el-button>
          <el-button
            v-if="can('create', 'Role')"
            type="primary"
            :icon="Plus"
            @click="openCreate"
          >
            新建角色
          </el-button>
        </div>
      </div>
    </template>

    <el-table
      v-loading="loading"
      :data="roles"
      stripe
      row-key="id"
    >
      <el-table-column
        label="角色"
        min-width="180"
      >
        <template #default="{ row }">
          <span>{{ row.name }}</span>
          <el-tag
            v-if="row.builtin"
            size="small"
            type="warning"
            class="builtin-tag"
          >
            内置
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column
        prop="description"
        label="说明"
        min-width="180"
      />
      <el-table-column
        label="权限"
        min-width="320"
      >
        <template #default="{ row }">
          <el-tag
            v-for="rule in row.permissions"
            :key="`${rule.subject}:${rule.action}`"
            size="small"
            class="perm-tag"
          >
            {{ permissionLabel(rule) }}
          </el-tag>
          <span
            v-if="row.permissions.length === 0"
            class="muted"
          >无权限</span>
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
        width="160"
        fixed="right"
      >
        <template #default="{ row }">
          <template v-if="!row.builtin">
            <el-button
              v-if="can('update', 'Role')"
              link
              type="primary"
              @click="openEdit(row)"
            >
              编辑
            </el-button>
            <el-button
              v-if="can('delete', 'Role')"
              link
              type="danger"
              @click="removeRole(row)"
            >
              删除
            </el-button>
          </template>
          <span
            v-else
            class="muted"
          >不可修改</span>
        </template>
      </el-table-column>
    </el-table>
  </el-card>

  <el-dialog
    v-model="dialogVisible"
    :title="editing ? '编辑角色' : '新建角色'"
    width="640px"
  >
    <el-form
      ref="formRef"
      :model="form"
      :rules="formRules"
      label-width="80px"
    >
      <el-form-item
        label="角色标识"
        prop="name"
      >
        <el-input
          v-model="form.name"
          :disabled="!!editing"
          placeholder="例如 auditor"
        />
      </el-form-item>
      <el-form-item label="说明">
        <el-input
          v-model="form.description"
          type="textarea"
          :rows="2"
          maxlength="255"
          show-word-limit
          placeholder="角色用途说明"
        />
      </el-form-item>
      <el-form-item label="权限">
        <div class="perm-grid">
          <div
            v-for="group in catalog"
            :key="group.subject"
            class="perm-row"
          >
            <span class="perm-subject">{{ group.label }}</span>
            <el-checkbox-group v-model="selection[group.subject]">
              <el-checkbox
                v-for="entry in group.actions"
                :key="entry.action"
                :value="entry.action"
              >
                {{ entry.label }}
              </el-checkbox>
            </el-checkbox-group>
          </div>
        </div>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="dialogVisible = false">
        取消
      </el-button>
      <el-button
        type="primary"
        :loading="saving"
        @click="submit"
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

.builtin-tag {
  margin-left: 6px;
}

.perm-tag {
  margin: 2px 6px 2px 0;
}

.muted {
  color: #909399;
}

.perm-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.perm-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.perm-subject {
  width: 72px;
  flex-shrink: 0;
  color: #606266;
}
</style>
