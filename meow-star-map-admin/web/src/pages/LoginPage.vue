<script setup lang="ts">
import { reactive, ref } from 'vue'
import type { FormInstance, FormRules } from 'element-plus'
import { ApiError } from '../api/client'
import { useAuthStore } from '../auth/store'

const { login } = useAuthStore()

const formRef = ref<FormInstance>()
const form = reactive({ username: '', password: '' })
const error = ref('')
const submitting = ref(false)

const rules: FormRules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }]
}

async function onSubmit(): Promise<void> {
  if (!formRef.value) return
  const valid = await formRef.value.validate().catch(() => false)
  if (!valid) return
  error.value = ''
  submitting.value = true
  try {
    await login(form.username, form.password)
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : '登录失败，请稍后再试'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <el-card
      class="login-card"
      shadow="always"
    >
      <template #header>
        <div class="login-title">
          喵星图 · 管理控制台
        </div>
      </template>
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-position="top"
        @submit.prevent="onSubmit"
      >
        <el-form-item
          label="用户名"
          prop="username"
        >
          <el-input
            v-model="form.username"
            placeholder="请输入用户名"
            autocomplete="username"
          />
        </el-form-item>
        <el-form-item
          label="密码"
          prop="password"
        >
          <el-input
            v-model="form.password"
            type="password"
            show-password
            placeholder="请输入密码"
            autocomplete="current-password"
          />
        </el-form-item>
        <el-alert
          v-if="error"
          :title="error"
          type="error"
          :closable="false"
          show-icon
        />
        <el-button
          type="primary"
          class="login-submit"
          :loading="submitting"
          native-type="submit"
        >
          登录
        </el-button>
      </el-form>
    </el-card>
  </div>
</template>

<style scoped>
.login-page {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #1f2d3d 0%, #334155 100%);
}

.login-card {
  width: 360px;
}

.login-title {
  font-size: 16px;
  font-weight: 600;
  text-align: center;
}

.login-submit {
  width: 100%;
  margin-top: 8px;
}
</style>
