<script setup>
import { inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { api } from '../lib/api.js'
import { getCurrentWeek } from '../lib/calendar.js'
import GuidePortrait from './GuidePortrait.vue'

const session = inject('session')
const openAuth = inject('openAuth')
const opened = ref(false)
const hasAvatar = ref(false)
const draft = ref('')
const replies = ref([])
const image = ref(null)
const preview = ref('')
const failure = ref('')
const busy = ref(false)
const messageBox = ref(null)
const input = ref(null)
const trigger = ref(null)
const panel = ref(null)
const viewportStyle = ref({})

async function toggle() {
  opened.value = !opened.value
  await nextTick()
  if (opened.value) {
    const target = window.matchMedia('(max-width: 620px)').matches ? panel.value : input.value || panel.value
    target?.focus({ preventScroll: true })
    scrollToEnd()
  } else trigger.value?.focus({ preventScroll: true })
}

function fitVisibleViewport() {
  const viewport = window.visualViewport
  if (!viewport || viewport.scale !== 1) {
    viewportStyle.value = {}
    return
  }
  const keyboardSpace = Math.max(0, document.documentElement.clientHeight - viewport.height - viewport.offsetTop)
  viewportStyle.value = {
    '--guide-visible-height': `${viewport.height}px`,
    '--guide-keyboard-space': `${keyboardSpace}px`,
  }
}

function scrollToEnd() {
  if (messageBox.value) messageBox.value.scrollTop = messageBox.value.scrollHeight
}

function removeImage() {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = ''
  image.value = null
}

function selectImage(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  failure.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    failure.value = '请选择 5 MB 以内的 JPG、PNG 或 WebP 图片。'
    return
  }
  removeImage()
  image.value = file
  preview.value = URL.createObjectURL(file)
}

function reset() {
  replies.value = []
  draft.value = ''
  failure.value = ''
  removeImage()
}

async function send() {
  const userId = session.user?.id
  if (!userId) { openAuth(); return }
  if (session.user.role !== 'admin') return
  const text = draft.value.trim()
  if (busy.value || (!text && !image.value)) return
  const form = new FormData()
  form.append('message', text || '请描述这张图片。')
  form.append('history', JSON.stringify(replies.value.slice(-8).map(({ role, content }) => ({ role, content }))))
  const week = getCurrentWeek()
  if (week) form.append('week', String(week))
  if (image.value) form.append('image', image.value)
  const sent = { role: 'user', content: text || '请描述这张图片。', image: Boolean(image.value) }
  busy.value = true
  failure.value = ''
  await nextTick()
  scrollToEnd()
  try {
    const { reply } = await api('/ai/chat', { method: 'POST', body: form })
    if (session.user?.id !== userId) return
    replies.value.push(sent, { role: 'assistant', content: reply })
    draft.value = ''
    removeImage()
  } catch (error) {
    if (session.user?.id === userId) failure.value = error.message
  } finally {
    busy.value = false
    await nextTick()
    scrollToEnd()
  }
}

function askPlan() {
  if (busy.value || !session.aiConfigured || session.user?.role !== 'admin') return
  draft.value = '请根据我的课表和待办，帮我安排未来 7 天做哪些任务、分别放在什么时间，尽量具体。'
  send()
}

function askMood() {
  if (busy.value || !session.aiConfigured || session.user?.role !== 'admin') return
  draft.value = '陪我聊聊今天吧，先根据我的手账和学习资料说说你看到的我，再给我一点建议。'
  send()
}

function onEnter(event) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  send()
}

watch(() => session.user?.id, reset)
onUnmounted(() => {
  removeImage()
  window.visualViewport?.removeEventListener('resize', fitVisibleViewport)
  window.visualViewport?.removeEventListener('scroll', fitVisibleViewport)
})
onMounted(async () => {
  fitVisibleViewport()
  window.visualViewport?.addEventListener('resize', fitVisibleViewport)
  window.visualViewport?.addEventListener('scroll', fitVisibleViewport)
  try {
    const response = await fetch('/images/guide-cutout.png', { method: 'HEAD' })
    hasAvatar.value = response.ok && !!response.headers.get('content-type')?.startsWith('image/')
  } catch { hasAvatar.value = false }
})
</script>

<template>
  <div class="guide" :style="viewportStyle" @keydown.esc.stop="opened && toggle()">
    <section v-if="opened" id="campus-guide" ref="panel" class="guide-panel" aria-labelledby="guide-title" tabindex="-1">
      <header class="guide-header">
        <span class="guide-avatar"><img v-if="hasAvatar" src="/images/guide-cutout.png" alt="" /><span v-else>AI</span></span>
        <div><h2 id="guide-title">我爱上课小助手</h2><p>DeepSeek</p></div>
        <div class="guide-header-actions">
          <button v-if="replies.length && session.user?.role === 'admin'" type="button" class="text-link small" :disabled="busy" @click="reset">清空</button>
          <button class="close-button" type="button" aria-label="关闭聊天" @click="toggle">×</button>
        </div>
      </header>
      <div ref="messageBox" class="guide-messages" role="log" aria-live="polite">
        <p v-if="!replies.length" class="bubble assistant">你好！我会先看看你最近的手账和学习资料，再陪你聊今天的心情；也可以按课表帮你安排任务时间。</p>
        <div v-for="(item, index) in replies" :key="index" class="bubble" :class="item.role">
          <small v-if="item.image">已发送一张图片</small>{{ item.content }}
        </div>
        <p v-if="busy" class="bubble assistant">正在回复…</p>
      </div>
      <div v-if="!session.user" class="guide-signin"><button class="btn btn-primary btn-small" type="button" @click="openAuth">站长登录</button></div>
      <div v-else-if="session.user.role !== 'admin'" class="guide-signin muted small">聊天功能仅供站长使用。</div>
      <form v-else class="guide-composer" @submit.prevent="send">
        <p v-if="!session.aiConfigured" class="small muted" role="status">DeepSeek 尚未配置。</p>
        <div v-if="preview" class="guide-preview">
          <img :src="preview" alt="待发送的图片" />
          <button type="button" class="guide-preview-remove" aria-label="移除图片" :disabled="busy" @click="removeImage">×</button>
        </div>
        <p v-if="failure" class="error-line" role="alert">{{ failure }}</p>
        <div class="guide-suggestions">
          <button type="button" class="guide-chip" :disabled="busy || !session.aiConfigured" @click="askMood">聊聊今天</button>
          <button type="button" class="guide-chip" :disabled="busy || !session.aiConfigured" @click="askPlan">帮我排这周</button>
        </div>
        <div class="guide-composer-row">
          <label class="guide-attach" title="添加图片">
            <span aria-hidden="true">+</span>
            <input type="file" aria-label="添加图片" accept="image/jpeg,image/png,image/webp" :disabled="busy" @change="selectImage" />
          </label>
          <textarea ref="input" v-model="draft" aria-label="聊天消息" placeholder="输入消息…" rows="1" maxlength="1500" :disabled="busy" @keydown.enter.exact="onEnter"></textarea>
          <button class="btn btn-primary btn-small guide-send" type="submit" :disabled="busy || (!draft.trim() && !image)">发送</button>
        </div>
      </form>
    </section>
    <button ref="trigger" type="button" class="guide-trigger" :class="{ 'guide-trigger-portrait': hasAvatar }" :aria-label="opened ? '收起 AI 小助手' : '打开 AI 小助手'" :aria-expanded="opened" :aria-controls="opened ? 'campus-guide' : undefined" @click="toggle">
      <span v-if="hasAvatar" class="guide-character"><GuidePortrait :active="opened" /></span>
      <span v-else class="guide-avatar">AI</span>
      <span class="guide-trigger-text">小助手</span>
    </button>
  </div>
</template>
