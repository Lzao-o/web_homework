<script setup>
import { computed, inject, ref, watch } from 'vue'
import { api } from '../lib/api.js'
import { dateKey } from '../lib/calendar.js'

const session = inject('session')
const openAuth = inject('openAuth')
const canEdit = computed(() => session.user?.role === 'admin')
const tasks = ref([])
const courses = ref([])
const filter = ref('all')
const editing = ref(false)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const status = ref('')
const today = dateKey()
const filters = [
  { value: 'all', label: '全部' },
  { value: 'todo', label: '待完成' },
  { value: 'done', label: '已完成' },
]

function newTask() {
  return { title: '', due: today, courseId: '' }
}

const form = ref(newTask())
const pendingCount = computed(() => tasks.value.filter((task) => !task.done).length)
const completedCount = computed(() => tasks.value.length - pendingCount.value)
const filteredTasks = computed(() => tasks.value.filter((task) => filter.value === 'all' || task.done === (filter.value === 'done'))
  .sort((left, right) => Number(left.done) - Number(right.done) || left.due.localeCompare(right.due)))
const courseNames = computed(() => Object.fromEntries(courses.value.map((course) => [course.id, course.name])))

watch(() => session.user?.id, async (userId, _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  editing.value = false
  tasks.value = []
  courses.value = []
  form.value = newTask()
  error.value = ''
  status.value = ''
  loading.value = Boolean(userId)
  if (!userId) return

  const [taskResult, courseResult] = await Promise.allSettled([api('/tasks'), api('/courses')])
  if (!active) return
  if (taskResult.status === 'fulfilled') tasks.value = taskResult.value
  else error.value = taskResult.reason.message
  if (courseResult.status === 'fulfilled') courses.value = courseResult.value
  loading.value = false
}, { immediate: true })

function toggleForm() {
  if (!canEdit.value) return
  editing.value = !editing.value
  error.value = ''
  status.value = ''
}

async function addTask() {
  if (!canEdit.value || busy.value) return

  const title = form.value.title.trim()
  status.value = ''
  if (!title) {
    error.value = '请填写任务名称。'
    return
  }

  busy.value = true
  error.value = ''
  try {
    const task = await api('/tasks', { method: 'POST', body: { ...form.value, title } })
    tasks.value.push(task)
    editing.value = false
    form.value = newTask()
    if (filter.value === 'done') filter.value = 'todo'
    status.value = '任务已添加。'
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = false
  }
}

async function changeTask(task, event) {
  if (!canEdit.value || busy.value) return

  const checkbox = event.target
  const done = checkbox.checked
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    const updated = await api(`/tasks/${task.id}`, { method: 'PATCH', body: { done } })
    tasks.value = tasks.value.map((entry) => entry.id === updated.id ? updated : entry)
    status.value = done ? '已标记为完成。' : '已移回待完成。'
  } catch (failure) {
    checkbox.checked = task.done
    error.value = failure.message
  } finally {
    busy.value = false
  }
}

async function removeTask(task) {
  if (!canEdit.value || busy.value) return

  busy.value = true
  error.value = ''
  status.value = ''
  try {
    await api(`/tasks/${task.id}`, { method: 'DELETE' })
    tasks.value = tasks.value.filter((entry) => entry.id !== task.id)
    status.value = '任务已删除。'
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="tasks-page">
    <header class="tasks-header">
      <div>
        <h1>任务计划</h1>
        <p>安排作业和复习事项，完成一件就勾掉一件。</p>
      </div>
      <button v-if="canEdit" class="task-button primary" type="button" :aria-expanded="editing" :disabled="busy" @click="toggleForm">添加任务</button>
    </header>

    <p v-if="error" class="task-feedback error" role="alert">{{ error }}</p>
    <p v-if="status" class="task-feedback success" role="status">{{ status }}</p>
    <div v-if="session.ready && !session.user" class="task-note">
      <p>登录后查看任务清单。</p>
      <button class="task-button" type="button" @click="openAuth()">登录</button>
    </div>

    <form v-if="canEdit && editing" class="task-card task-editor" @submit.prevent="addTask">
      <h2>添加任务</h2>
      <div class="task-fields">
        <label>任务名称<input v-model="form.title" required maxlength="120" placeholder="例如 完成网页设计初稿"></label>
        <label>截止日期<input v-model="form.due" type="date" required></label>
        <label>关联课程 <span>选填</span><select v-model="form.courseId"><option value="">选择课程</option><option v-for="course in courses" :key="course.id" :value="course.id">{{ course.name }}</option></select></label>
      </div>
      <div class="task-controls">
        <button class="task-button primary" type="submit" :disabled="busy">保存任务</button>
        <button class="task-button" type="button" :disabled="busy" @click="editing = false">取消</button>
      </div>
    </form>

    <section v-if="session.user" class="task-card" aria-labelledby="task-list-heading">
      <div class="task-list-header">
        <div>
          <h2 id="task-list-heading">待办清单</h2>
          <p>待完成 {{ pendingCount }} 项 · 已完成 {{ completedCount }} 项</p>
        </div>
        <div class="task-filters" role="group" aria-label="筛选任务">
          <button v-for="option in filters" :key="option.value" type="button" :aria-pressed="filter === option.value" @click="filter = option.value">{{ option.label }}</button>
        </div>
      </div>

      <p v-if="loading" class="empty-tasks" role="status">正在读取任务…</p>
      <p v-else-if="!filteredTasks.length" class="empty-tasks">{{ filter === 'todo' ? '现在没有待完成的任务。' : filter === 'done' ? '已完成的任务会出现在这里。' : '还没有任务。' }}</p>
      <ul v-else class="task-list">
        <li v-for="task in filteredTasks" :key="task.id" :class="{ 'task-done': task.done }">
          <div class="task-check">
            <label v-if="canEdit" class="task-checkbox">
              <input type="checkbox" :checked="task.done" :disabled="busy" :aria-label="`${task.done ? '恢复任务' : '完成任务'} ${task.title}`" @change="changeTask(task, $event)">
            </label>
            <span class="task-detail">
              <strong>{{ task.title }}</strong>
              <span v-if="courseNames[task.courseId]">{{ courseNames[task.courseId] }}</span>
            </span>
          </div>
          <div class="task-meta">
            <span v-if="!canEdit" class="task-status" :class="{ 'is-complete': task.done }">{{ task.done ? '已完成' : '待完成' }}</span>
            <span class="due-badge" :class="{ 'due-urgent': !task.done && task.due <= today }">
              <span v-if="!task.done && task.due < today">已逾期 · </span>
              <span v-else-if="!task.done && task.due === today">今天截止 · </span>
              <time :datetime="task.due">{{ task.due }}</time>
            </span>
            <button v-if="canEdit" class="task-button remove-task" type="button" :aria-label="`删除 ${task.title}`" :disabled="busy" @click="removeTask(task)">删除</button>
          </div>
        </li>
      </ul>
    </section>
  </section>
</template>

<style scoped>
.tasks-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; min-width: 0; }
.tasks-header, .task-note, .task-list-header { display: flex; align-items: center; justify-content: space-between; gap: .85rem; flex-wrap: wrap; }
.tasks-header h1, .task-card h2, .task-note p { margin: 0; }
.tasks-header p, .task-list-header p, .empty-tasks { margin: .4rem 0 0; color: #52677f; }
.task-card { background: white; border: 1px solid #dce8f3; border-radius: 1.2rem; box-shadow: 0 8px 30px #193f6510; overflow: hidden; }
.task-note { padding: .85rem 1rem; border: 1px solid #d3e8fa; background: #edf7ff; border-radius: .85rem; }
.task-editor, .task-list-header { padding: clamp(1rem, 2.5vw, 1.5rem); }
.task-editor { display: grid; gap: 1rem; }
.task-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: .9rem; }
.task-fields label { display: grid; gap: .3rem; font-size: .875rem; font-weight: 600; color: #31516f; }
.task-fields label span { display: inline; font-size: .8rem; font-weight: 400; }
.task-fields input, .task-fields select { width: 100%; min-width: 0; border: 1px solid #c9dcf2; border-radius: .55rem; padding: .48rem .6rem; min-height: 2.5rem; color: #183a57; background: #fbfdff; font: inherit; }
.task-controls, .task-meta, .task-filters { display: flex; align-items: center; flex-wrap: wrap; gap: .55rem; }
.task-button, .task-filters button { border: 1px solid #c9dcf2; border-radius: .65rem; padding: .58rem .85rem; color: #174a80; background: #f5faff; font: inherit; font-weight: 600; cursor: pointer; }
.task-button.primary { color: white; background: #285f9f; border-color: #285f9f; }
.task-button:hover:not(:disabled), .task-filters button:hover { filter: brightness(.95); }
.task-button:disabled { opacity: .6; cursor: default; }
.task-feedback { padding: .65rem .85rem; margin: 0; border: 1px solid; border-radius: .6rem; }
.task-feedback.error { color: #942826; background: #fff5f4; border-color: #f1ccca; }
.task-feedback.success { color: #255f49; background: #effaf4; border-color: #cce7d8; }
.task-filters { gap: .2rem; border: 1px solid #dce8f3; border-radius: .75rem; background: #f5faff; padding: .2rem; }
.task-filters button { border: 0; padding: .45rem .65rem; font-size: .875rem; }
.task-filters button[aria-pressed=true] { background: #dceeff; color: #143f6a; }
.task-list { margin: 0; padding: 0; list-style: none; }
.task-list li { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; padding: .85rem clamp(1rem, 2.5vw, 1.5rem); border-top: 1px solid #e6eff7; }
.task-check { display: flex; align-items: center; gap: .7rem; min-width: 0; }
.task-checkbox { display: grid; place-items: center; flex: none; cursor: pointer; }
.task-check input { width: 1.15rem; height: 1.15rem; accent-color: #285f9f; flex: none; }
.task-detail { display: grid; min-width: 0; gap: .2rem; overflow-wrap: anywhere; }
.task-detail span { font-size: .875rem; color: #52677f; }
.task-done strong { text-decoration: line-through; color: #52677f; }
.due-badge { border-radius: .55rem; padding: .35rem .52rem; background: #edf5fc; color: #345b7b; font-size: .875rem; }
.due-badge.due-urgent { background: #fff0dc; color: #805015; }
.task-status { border-radius: .55rem; padding: .35rem .52rem; color: #435a71; background: #eff3f8; font-size: .875rem; }
.task-status.is-complete { color: #255f49; background: #effaf4; }
.remove-task { padding: .35rem .55rem; font-size: .875rem; }
.empty-tasks { padding: .8rem clamp(1rem, 2.5vw, 1.5rem) 1.5rem; }
@media (max-width: 42rem) {
  .task-list-header { align-items: flex-start; }
  .task-list li { display: grid; grid-template-columns: minmax(0, 1fr); gap: .4rem; }
  .task-checkbox { width: 2.75rem; min-height: 2.75rem; }
  .task-button, .task-filters button, .task-fields input, .task-fields select { min-height: 2.75rem; }
  .task-fields input, .task-fields select { font-size: 1rem; }
}
@media (max-width: 24rem) {
  .task-fields { grid-template-columns: minmax(0, 1fr); }
}
</style>
