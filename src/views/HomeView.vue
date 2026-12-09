<script setup>
import { computed, inject, onMounted, ref, watch } from 'vue'
import { api } from '../lib/api.js'
import { getCurrentWeek, weekIncludes, weekday } from '../lib/calendar.js'

const session = inject('session')
const openAuth = inject('openAuth')
const date = new Date()
const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(date)
const week = computed(() => getCurrentWeek() ?? (session.mode === 'demo' ? 1 : null))
const courses = ref([])
const tasks = ref([])
const entries = ref([])
const loading = ref(false)
const error = ref('')
const audio = ref(null)
const playing = ref(false)
const hasMusic = ref(false)
const musicUrl = '/music/home-bgm.mp3'

const todaysCourses = computed(() => courses.value.filter(course => course.day === weekday(date) && week.value && weekIncludes(course.weeks, week.value)).sort((a, b) => a.start - b.start).slice(0, 3))
const upcomingTasks = computed(() => tasks.value.filter(task => !task.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999')).slice(0, 3))
const latestEntry = computed(() => [...entries.value].sort((a, b) => b.date.localeCompare(a.date))[0])

async function refresh(userId) {
  courses.value = []
  tasks.value = []
  entries.value = []
  error.value = ''
  loading.value = Boolean(userId)
  if (!userId) return
  try {
    const result = await Promise.all([api('/courses'), api('/tasks'), api('/entries?scope=mine')])
    if (session.user?.id === userId) [courses.value, tasks.value, entries.value] = result
  } catch (failure) {
    if (session.user?.id === userId) error.value = failure.message
  } finally {
    if (session.user?.id === userId) loading.value = false
  }
}

async function toggleMusic() {
  if (!audio.value.paused) { audio.value.pause(); return }
  try { await audio.value.play() } catch { playing.value = false }
}

watch(() => session.user?.id, refresh, { immediate: true })
onMounted(async () => {
  try {
    const response = await fetch(musicUrl, { method: 'HEAD' })
    hasMusic.value = response.ok && !!response.headers.get('content-type')?.startsWith('audio/')
  } catch { hasMusic.value = false }
})
</script>

<template>
  <section class="home-hero" aria-labelledby="home-title">
    <img class="hero-photo" src="/images/campus.png" alt="晴天里绿树掩映的校园图书馆" fetchpriority="high" />
    <div class="hero-content">
      <p class="hero-date">{{ todayLabel }}</p>
      <h1 id="home-title">今天的<br />校园生活</h1>
      <p>看看今天的课和作业，也给校园日常留一笔。</p>
      <div class="hero-actions">
        <button v-if="!session.user && session.mode === 'demo'" class="btn btn-primary" type="button" @click="openAuth">体验课伴</button>
        <RouterLink v-else class="btn btn-primary" to="/schedule">查看课表</RouterLink>
        <RouterLink class="btn btn-white" to="/journal">记一笔</RouterLink>
      </div>
    </div>
    <div v-if="hasMusic" class="hero-player">
      <audio ref="audio" :src="musicUrl" loop preload="none" @play="playing = true" @pause="playing = false" />
      <button type="button" class="btn btn-white btn-small" :aria-pressed="playing" @click="toggleMusic"><span aria-hidden="true">♫</span> {{ playing ? '暂停音乐' : '播放音乐' }}</button>
    </div>
  </section>

  <section class="home-overview" aria-labelledby="overview-title">
    <div class="overview-heading">
      <h2 id="overview-title">今日概览</h2>
      <span v-if="session.user && week" class="muted small">第 {{ week }} 周</span>
    </div>
    <p v-if="error" class="error-line" role="status">{{ error }} <button class="text-link" @click="refresh(session.user.id)">重试</button></p>
    <div class="overview-grid" :aria-busy="loading">
      <article class="overview-card card">
        <div class="overview-title"><span class="overview-symbol symbol-calendar" aria-hidden="true">▦</span><h3>今日课程</h3></div>
        <ul v-if="todaysCourses.length" class="summary-list">
          <li v-for="course in todaysCourses" :key="course.id"><strong>{{ course.name }}</strong><small>第 {{ course.start }}–{{ course.end }} 节<span v-if="course.room"> · {{ course.room }}</span></small></li>
        </ul>
        <p v-else>{{ loading ? '正在读取课程…' : !session.user ? '登录后查看今天的上课安排。' : !week ? '到课表设置开学日期，即可查看今日课程。' : '今天没有排课。' }}</p>
        <RouterLink class="text-link" to="/schedule">打开课表</RouterLink>
      </article>
      <article class="overview-card card">
        <div class="overview-title"><span class="overview-symbol symbol-tasks" aria-hidden="true">✓</span><h3>临近截止</h3></div>
        <ul v-if="upcomingTasks.length" class="summary-list">
          <li v-for="task in upcomingTasks" :key="task.id"><strong>{{ task.title }}</strong><small>{{ task.due || '未设置截止日期' }}</small></li>
        </ul>
        <p v-else>{{ loading ? '正在读取任务…' : !session.user ? '登录后查看作业和待办。' : '当前没有待完成的任务。' }}</p>
        <RouterLink class="text-link" to="/tasks">查看任务</RouterLink>
      </article>
      <article class="overview-card card">
        <div class="overview-title"><span class="overview-symbol symbol-journal" aria-hidden="true">✎</span><h3>最近手账</h3></div>
        <div v-if="latestEntry" class="latest-entry"><small>{{ latestEntry.date }}</small><p>{{ latestEntry.text || '一条照片记录' }}</p></div>
        <p v-else>{{ loading ? '正在读取手账…' : !session.user ? '把校园里的日常记下来。' : '还没有记录，今天有什么值得记下？' }}</p>
        <RouterLink class="text-link" to="/journal">打开手账</RouterLink>
      </article>
    </div>
  </section>
</template>
