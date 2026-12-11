<script setup>
import { onMounted, provide, reactive, ref } from 'vue'
import { api } from './lib/api.js'
import ChatGuide from './components/ChatGuide.vue'
import MusicPlayer from './components/MusicPlayer.vue'

const nav = [
  ['/', '首页'], ['/schedule', '我的课表'], ['/tasks', '任务计划'],
  ['/journal', '生活手账'], ['/resources', '学习资料'], ['/about', '站长简介'],
]
const session = reactive({ user: null, ready: false, mode: '', aiConfigured: false })
const authDialog = ref(null)
const authMode = ref('login')
const username = ref('')
const password = ref('')
const confirmPassword = ref('')
const busy = ref(false)
const authError = ref('')
const notice = ref('')

function openAuth() {
  authError.value = ''
  authMode.value = 'login'
  username.value = ''
  password.value = ''
  confirmPassword.value = ''
  if (!authDialog.value.open) authDialog.value.showModal()
}

provide('session', session)
provide('openAuth', openAuth)

async function loadSession() {
  const [health, account] = await Promise.allSettled([api('/health'), api('/auth/me')])
  if (health.status === 'fulfilled') {
    session.mode = health.value.mode
    session.aiConfigured = health.value.aiConfigured
  } else {
    notice.value = '后端暂时无法连接。'
  }
  if (account.status === 'fulfilled') session.user = account.value.user
  session.ready = true
}

function switchAuth() {
  authMode.value = authMode.value === 'login' ? 'register' : 'login'
  authError.value = ''
  password.value = ''
  confirmPassword.value = ''
}

function clearAuthError() {
  authError.value = ''
}

async function authenticate(demo = false) {
  authError.value = ''
  if (!demo && authMode.value === 'register' && password.value !== confirmPassword.value) {
    authError.value = '两次输入的密码不一致，请重新确认。'
    return
  }
  busy.value = true
  try {
    const { user } = await api(`/auth/${demo ? 'demo' : authMode.value}`, {
      method: 'POST', body: demo ? {} : { username: username.value, password: password.value },
    })
    session.user = user
    password.value = ''
    confirmPassword.value = ''
    notice.value = ''
    authDialog.value.close()
  } catch (error) {
    authError.value = error.message
  } finally {
    busy.value = false
  }
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' })
    session.user = null
  } catch (error) {
    notice.value = error.message
  }
}

onMounted(loadSession)
</script>

<template>
  <a class="skip-link" href="#main-content">跳到正文</a>
  <header class="site-header">
    <div class="site-width header-inner">
      <RouterLink to="/" class="brand" aria-label="我爱上课首页">
        <span class="brand-mark" aria-hidden="true"></span>
        <span>我爱上课</span>
      </RouterLink>
      <nav class="site-nav" aria-label="主导航">
        <RouterLink v-for="[path, label] of nav" :key="path" :to="path">{{ label }}</RouterLink>
      </nav>
      <div class="account">
        <template v-if="session.user">
          <span class="account-name" :title="session.user.username">{{ session.user.username }}<span v-if="session.user.role === 'admin'" class="role-label">站长</span></span>
          <button class="btn btn-small btn-quiet" type="button" @click="logout">退出</button>
        </template>
        <button v-else class="btn btn-small btn-outline" type="button" @click="openAuth">登录</button>
        <MusicPlayer />
      </div>
    </div>
  </header>

  <main id="main-content" class="site-width site-main">
    <p v-if="notice" class="error-line" role="status">{{ notice }} <button class="text-link" @click="notice = ''; loadSession()">重试</button></p>
    <RouterView />
  </main>

  <footer class="site-footer site-width">
    <span><strong>我爱上课</strong> · 校园生活助手</span>
    <RouterLink to="/about">关于本站</RouterLink>
  </footer>

  <ChatGuide />

  <dialog ref="authDialog" class="app-dialog" aria-labelledby="auth-title">
    <button class="close-button" type="button" aria-label="关闭登录窗口" @click="authDialog.close()">×</button>
    <h2 id="auth-title">{{ authMode === 'login' ? '登录我爱上课' : '注册我爱上课' }}</h2>
    <p v-if="authMode === 'register'" class="auth-hint muted small">注册后可浏览我爱上课，并在生活手账发帖。</p>
    <form class="stack" @submit.prevent="authenticate()">
      <label>用户名<input v-model.trim="username" required maxlength="24" autocomplete="username" /></label>
      <label>密码<input v-model="password" type="password" required :minlength="authMode === 'register' ? 8 : undefined" maxlength="72" :autocomplete="authMode === 'login' ? 'current-password' : 'new-password'" @input="clearAuthError" /></label>
      <label v-if="authMode === 'register'">确认密码<input v-model="confirmPassword" name="confirmPassword" type="password" required minlength="8" maxlength="72" autocomplete="new-password" @input="clearAuthError" /></label>
      <p v-if="authError" class="error-line" role="alert">{{ authError }}</p>
      <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? '处理中…' : authMode === 'login' ? '登录' : '创建账号' }}</button>
    </form>
    <div class="dialog-actions">
      <button class="text-link" type="button" @click="switchAuth">{{ authMode === 'login' ? '创建账号' : '返回登录' }}</button>
      <button v-if="session.mode === 'demo'" class="text-link" type="button" :disabled="busy" @click="authenticate(true)">体验演示</button>
    </div>
    <p v-if="session.mode === 'demo'" class="muted small">本地演示数据在服务重启后清空。</p>
  </dialog>
</template>
