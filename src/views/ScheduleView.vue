<script setup>
import { computed, inject, ref, watch } from 'vue'
import { api } from '../lib/api.js'
import {
  getCurrentWeek, parseCourseTable, sampleCourseCsv, TERM_START_KEY,
  validateCourse, weekday, weekdays, weekIncludes,
} from '../lib/calendar.js'

const session = inject('session')
const openAuth = inject('openAuth')
const periods = Array.from({ length: 12 }, (_, index) => index + 1)
const weeks = Array.from({ length: 30 }, (_, index) => index + 1)
const today = weekday()
const semesterStart = ref(localStorage.getItem(TERM_START_KEY) || '')
const currentWeek = computed(() => getCurrentWeek(semesterStart.value))
const selectedWeek = ref(currentWeek.value || 1)
const courses = ref([])
const canEdit = computed(() => session.user?.role === 'admin')
const loading = ref(false)
const busy = ref(false)
const readingFile = ref(false)
const error = ref('')
const status = ref('')
const panel = ref('')
const input = ref('')
const preview = ref(null)

function newCourse() {
  return { name: '', day: 1, start: 1, end: 2, weeks: '1-16', room: '', teacher: '' }
}

const form = ref(newCourse())
const sortedCourses = computed(() => [...courses.value].sort((left, right) => left.day - right.day || left.start - right.start))
const visibleCourses = computed(() => sortedCourses.value.filter((course) => weekIncludes(course.weeks, selectedWeek.value)))
const highlightToday = computed(() => selectedWeek.value === currentWeek.value ||
  (!semesterStart.value && selectedWeek.value === 1 && session.mode === 'demo'))
const grid = computed(() => {
  const days = weekdays.map(() => [])
  for (const course of visibleCourses.value) {
    const blocks = days[course.day - 1]
    const previous = blocks.at(-1)
    if (previous && course.start <= previous.end) {
      previous.end = Math.max(previous.end, course.end)
      previous.courses.push(course)
    } else {
      blocks.push({ start: course.start, end: course.end, courses: [course] })
    }
  }

  return periods.map((period) => days.flatMap((blocks, index) => {
    const block = blocks.find(({ start, end }) => start <= period && period <= end)
    if (block && block.start !== period) return []
    return [{ day: index + 1, span: block ? block.end - block.start + 1 : 1, courses: block?.courses ?? [] }]
  }))
})

watch(() => session.user?.id, async (userId, _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  courses.value = []
  form.value = newCourse()
  panel.value = ''
  input.value = ''
  preview.value = null
  readingFile.value = false
  error.value = ''
  status.value = ''
  loading.value = Boolean(userId)
  if (!userId) return

  try {
    const records = await api('/courses')
    if (active) courses.value = records
  } catch (failure) {
    if (active) error.value = failure.message
  } finally {
    if (active) loading.value = false
  }
}, { immediate: true })

function setSemesterStart(event) {
  const date = event.target.value
  if (date && new Date(`${date}T00:00:00Z`).getUTCDay() !== 1) {
    event.target.value = semesterStart.value
    error.value = '请选择第 1 周的星期一。'
    return
  }

  error.value = ''
  semesterStart.value = date
  if (date) localStorage.setItem(TERM_START_KEY, date)
  else localStorage.removeItem(TERM_START_KEY)
  selectedWeek.value = currentWeek.value || 1
}

function showPanel(name) {
  if (!canEdit.value) return
  panel.value = panel.value === name ? '' : name
  error.value = ''
  status.value = ''
}

async function saveCourse() {
  if (!canEdit.value || busy.value) return

  error.value = ''
  status.value = ''
  const result = validateCourse(form.value)
  if (result.error) {
    error.value = result.error
    return
  }

  busy.value = true
  try {
    const course = await api('/courses', { method: 'POST', body: result.course })
    courses.value.push(course)
    form.value = newCourse()
    panel.value = ''
    status.value = '课程已添加。'
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = false
  }
}

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(['\uFEFF', sampleCourseCsv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '课伴课表导入模板.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function readFile(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || !canEdit.value || readingFile.value) return
  const userId = session.user.id
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf'
  preview.value = null
  status.value = ''
  error.value = ''
  if (file.size > (isPdf ? 8 * 1024 * 1024 : 512 * 1024)) {
    error.value = isPdf ? '课表 PDF 不能超过 8 MB。' : 'CSV 文件不能超过 512 KB。'
    return
  }

  readingFile.value = true
  try {
    if (isPdf) {
      const { parseSchedulePdf } = await import('../lib/schedulePdf.js')
      const result = await parseSchedulePdf(file)
      if (session.user?.id !== userId) return
      input.value = ''
      preview.value = result
    } else {
      const content = await file.text()
      if (session.user?.id !== userId) return
      input.value = content
      previewImport()
    }
  } catch (failure) {
    if (session.user?.id === userId) {
      error.value = isPdf ? failure.message || '无法识别此课表 PDF。' : '无法读取此文件，请尝试另存为 UTF-8 CSV。'
    }
  } finally {
    if (session.user?.id === userId) readingFile.value = false
  }
}

function previewImport() {
  error.value = ''
  status.value = ''
  preview.value = null
  if (input.value.length > 512 * 1024) {
    error.value = '课表内容过长，请分批导入。'
    return
  }
  try {
    preview.value = parseCourseTable(input.value)
  } catch (failure) {
    error.value = failure.message
  }
}

async function confirmImport() {
  if (!canEdit.value || busy.value || readingFile.value || !preview.value?.courses.length || preview.value.errors.length) return
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    const result = await api('/courses/import', { method: 'POST', body: { courses: preview.value.courses } })
    panel.value = ''
    preview.value = null
    input.value = ''
    status.value = `已导入 ${result.added} 条排课记录，跳过 ${result.skipped} 条重复记录。`
    courses.value = await api('/courses')
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = false
  }
}

async function removeCourse(course) {
  if (!canEdit.value || busy.value) return

  busy.value = true
  error.value = ''
  status.value = ''
  try {
    await api(`/courses/${course.id}`, { method: 'DELETE' })
    courses.value = courses.value.filter((entry) => entry.id !== course.id)
    status.value = '课程已删除。'
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="schedule-page">
    <header class="schedule-heading">
      <div>
        <h1>我的课表</h1>
        <p>按周查看课程、节次和上课地点。</p>
      </div>
      <div v-if="canEdit" class="schedule-actions">
        <button class="schedule-button" type="button" :aria-expanded="panel === 'import'" :disabled="busy || readingFile" @click="showPanel('import')">导入课表</button>
        <button class="schedule-button primary" type="button" :aria-expanded="panel === 'add'" :disabled="busy || readingFile" @click="showPanel('add')">添加课程</button>
      </div>
    </header>

    <p v-if="error" class="schedule-feedback error" role="alert">{{ error }}</p>
    <p v-if="status" class="schedule-feedback success" role="status">{{ status }}</p>

    <div v-if="session.ready && !session.user" class="schedule-note">
      <p>登录后查看课表。</p>
      <button class="schedule-button" type="button" @click="openAuth()">登录</button>
    </div>

    <form v-if="canEdit && panel === 'add'" class="schedule-card schedule-editor" @submit.prevent="saveCourse">
      <h2>添加课程</h2>
      <div class="schedule-fields">
        <label>课程名称<input v-model="form.name" maxlength="80" required placeholder="例如 Web 开发技术"></label>
        <label>星期<select v-model.number="form.day"><option v-for="(day, index) in weekdays" :key="day" :value="index + 1">{{ day }}</option></select></label>
        <label>开始节次<select v-model.number="form.start"><option v-for="period in periods" :key="period" :value="period">第 {{ period }} 节</option></select></label>
        <label>结束节次<select v-model.number="form.end"><option v-for="period in periods" :key="period" :value="period">第 {{ period }} 节</option></select></label>
        <label>周次<input v-model="form.weeks" required maxlength="60" placeholder="1-16 或 1-16单"></label>
        <label>教室 <span class="optional">选填</span><input v-model="form.room" maxlength="80" placeholder="例如 教学楼 302"></label>
        <label>教师 <span class="optional">选填</span><input v-model="form.teacher" maxlength="60"></label>
      </div>
      <div class="schedule-actions">
        <button class="schedule-button primary" type="submit" :disabled="busy">保存课程</button>
        <button class="schedule-button" type="button" :disabled="busy" @click="panel = ''">取消</button>
      </div>
    </form>

    <div v-if="canEdit && panel === 'import'" class="schedule-card schedule-editor">
      <h2>批量导入</h2>
      <p>选择教务系统导出的 PDF，系统会自动识别课程并生成预览。也可导入 CSV 或粘贴表格。</p>
      <div class="schedule-actions">
        <label class="schedule-file" for="schedule-source">课表文件</label>
        <input id="schedule-source" type="file" accept=".pdf,.csv,application/pdf,text/csv" :disabled="busy || readingFile" @change="readFile">
        <button class="schedule-button" type="button" :disabled="busy || readingFile" @click="downloadTemplate">下载 CSV 模板</button>
      </div>
      <p v-if="readingFile" role="status">正在识别课表…</p>
      <label class="schedule-paste">粘贴课表内容<textarea v-model="input" rows="4" placeholder="支持 CSV 或从表格复制的制表符格式" :disabled="busy || readingFile" @input="preview = null"></textarea></label>
      <div class="schedule-actions">
        <button class="schedule-button" type="button" :disabled="busy || readingFile || !input.trim()" @click="previewImport">预览粘贴内容</button>
        <button v-if="preview?.courses.length && !preview.errors.length" class="schedule-button primary" type="button" :disabled="busy || readingFile" @click="confirmImport">确认导入 {{ preview.courses.length }} 条</button>
      </div>
      <div v-if="preview?.errors.length" class="schedule-feedback error" role="alert">
        <ul><li v-for="message in preview.errors" :key="message">{{ message }}</li></ul>
      </div>
      <ul v-if="preview?.warnings?.length" class="schedule-import-warnings" role="status">
        <li v-for="message in preview.warnings" :key="message">{{ message }}</li>
      </ul>
      <div v-if="preview?.courses.length" class="schedule-preview" tabindex="0" aria-label="课表导入预览">
        <table>
          <caption>课程预览</caption>
          <thead><tr><th scope="col">课程名称</th><th scope="col">星期</th><th scope="col">节次</th><th scope="col">周次</th><th scope="col">教室</th><th scope="col">教师</th></tr></thead>
          <tbody>
            <tr v-for="(course, index) in preview.courses" :key="index">
              <td>{{ course.name }}</td><td>{{ weekdays[course.day - 1] }}</td><td>{{ course.start }}–{{ course.end }}</td>
              <td>{{ course.weeks }}</td><td>{{ course.room || '—' }}</td><td>{{ course.teacher || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <section v-if="session.user" class="schedule-card schedule-board" aria-labelledby="week-heading">
      <div class="schedule-board-header">
        <div>
          <h2 id="week-heading">第 {{ selectedWeek }} 周</h2>
          <p v-if="loading">正在读取课程…</p>
          <p v-else>本周 {{ visibleCourses.length }} 门课程</p>
        </div>
        <div class="schedule-controls">
          <label>切换周次<select v-model.number="selectedWeek"><option v-for="week in weeks" :key="week" :value="week">第 {{ week }} 周</option></select></label>
          <label>第 1 周的星期一<input type="date" :value="semesterStart" @change="setSemesterStart"></label>
          <button v-if="currentWeek && selectedWeek !== currentWeek" class="schedule-button" type="button" @click="selectedWeek = currentWeek">返回本周</button>
        </div>
      </div>
      <div class="schedule-table">
        <table class="week-table" aria-labelledby="week-heading">
          <thead>
            <tr>
              <th scope="col">节次</th>
              <th v-for="(day, index) in weekdays" :key="day" scope="col" :aria-label="highlightToday && today === index + 1 ? `${day}，今天` : day" :class="{ 'today-column': highlightToday && today === index + 1 }">
                <span class="weekday-full">{{ day }}</span><span class="weekday-short">周{{ day.slice(-1) }}</span>
                <span v-if="highlightToday && today === index + 1" class="today-label">今天</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in grid" :key="index">
              <th scope="row">{{ index + 1 }}</th>
              <td v-for="cell in row" :key="cell.day" :rowspan="cell.span" :class="{
                'today-column': highlightToday && today === cell.day,
                'last-day': cell.day === 7,
                'single-course': cell.courses.length === 1,
              }">
                <div v-for="course in cell.courses" :key="course.id" class="week-course" :class="{ 'overlapping-course': cell.courses.length > 1 }">
                  <strong>{{ course.name }}</strong>
                  <span>{{ course.start === course.end ? course.start : `${course.start}–${course.end}` }}节</span>
                  <span v-if="course.room">{{ course.room }}</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="session.user" class="schedule-card schedule-courses">
      <h2>已添加的课程</h2>
      <p v-if="!courses.length && !loading">{{ canEdit ? '添加一门课程，或批量导入整个学期的课表。' : '课表还没有课程。' }}</p>
      <ul v-else>
        <li v-for="course in sortedCourses" :key="course.id">
          <div><strong>{{ course.name }}</strong><p>{{ weekdays[course.day - 1] }} · 第 {{ course.start }}–{{ course.end }} 节 · 第 {{ course.weeks }} 周<span v-if="course.room"> · {{ course.room }}</span></p></div>
          <button v-if="canEdit" class="schedule-button" type="button" :aria-label="`删除 ${course.name}`" :disabled="busy" @click="removeCourse(course)">删除</button>
        </li>
      </ul>
    </section>
  </section>
</template>

<style scoped>
.schedule-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; min-width: 0; }
.schedule-heading, .schedule-board-header, .schedule-note { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
.schedule-heading h1, .schedule-card h2, .schedule-note p { margin: 0; }
.schedule-heading p, .schedule-board-header p, .schedule-courses p, .schedule-editor > p { color: #52677f; margin: .4rem 0 0; }
.schedule-card { overflow: hidden; background: white; border: 1px solid #dce8f3; border-radius: 1.2rem; box-shadow: 0 8px 30px #193f6510; }
.schedule-editor, .schedule-board-header, .schedule-courses { padding: clamp(1rem, 2.5vw, 1.5rem); }
.schedule-editor { display: grid; gap: 1rem; }
.schedule-note { padding: .85rem 1rem; border: 1px solid #d3e8fa; background: #edf7ff; border-radius: .85rem; }
.schedule-actions, .schedule-controls { display: flex; align-items: end; gap: .65rem; flex-wrap: wrap; }
.schedule-button, .schedule-file, .schedule-page input::file-selector-button { border: 1px solid #c9dcf2; border-radius: .65rem; padding: .58rem .85rem; color: #174a80; background: #f5faff; font: inherit; font-weight: 600; cursor: pointer; }
.schedule-button.primary { color: white; background: #285f9f; border-color: #285f9f; }
.schedule-button:hover:not(:disabled) { filter: brightness(.95); }
.schedule-button:disabled { opacity: .6; cursor: default; }
.schedule-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: .9rem; }
.schedule-controls label, .schedule-fields label, .schedule-paste { display: grid; gap: .3rem; font-size: .875rem; font-weight: 600; color: #31516f; }
.schedule-page input:not([type=file]), .schedule-page select, .schedule-page textarea { width: 100%; min-width: 0; border: 1px solid #c9dcf2; border-radius: .55rem; padding: .48rem .6rem; min-height: 2.5rem; color: #183a57; background: #fbfdff; font: inherit; }
.schedule-page input[type=file] { max-width: 100%; font: inherit; }
.schedule-page input::file-selector-button { margin-right: .45rem; }
.schedule-file { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.schedule-feedback { padding: .65rem .85rem; margin: 0; border: 1px solid; border-radius: .6rem; }
.schedule-feedback p { margin: 0 0 .35rem; }
.schedule-feedback ul { margin: 0; }
.schedule-feedback.error { color: #942826; background: #fff5f4; border-color: #f1ccca; }
.schedule-feedback.success { color: #255f49; background: #effaf4; border-color: #cce7d8; }
.schedule-import-warnings { padding: .55rem .85rem .55rem 1.9rem; border-radius: .6rem; color: #47637d; background: #edf6ff; font-size: .9rem; }
.schedule-preview { overflow: auto; }
.schedule-page table { width: 100%; border-collapse: collapse; }
.schedule-preview table { min-width: 38rem; font-size: .875rem; }
.schedule-preview caption { text-align: left; margin-bottom: .5rem; color: #31516f; }
.schedule-preview td, .schedule-preview th { padding: .5rem; border: 1px solid #dce8f3; text-align: left; }
.week-table { table-layout: fixed; }
.week-table th:first-child { width: 3.8rem; }
.week-table th, .week-table td { text-align: center; border-top: 1px solid #e6eff7; border-right: 1px solid #e6eff7; }
.week-table thead th:last-child, .week-table .last-day { border-right: 0; }
.week-table th { background: #f7fbff; color: #335571; font-size: .875rem; padding: .6rem .25rem; }
.week-table td { height: 3.15rem; padding: .2rem; vertical-align: top; }
.week-table .today-column { background: #ebf6ff; }
.today-label { display: block; font-size: .75rem; color: #356393; }
.weekday-short { display: none; }
.week-table .single-course { position: relative; isolation: isolate; }
.single-course::before { content: ''; position: absolute; z-index: -1; inset: .2rem; border-left: 3px solid #77a9d7; border-radius: .35rem; background: #dceeff; }
.week-course { display: grid; gap: .1rem; padding: .35rem .45rem; text-align: left; color: #184675; font-size: .875rem; overflow-wrap: anywhere; }
.week-course span { font-size: .8rem; }
.overlapping-course { border-left: 3px solid #77a9d7; border-radius: .35rem; background: #dceeff; }
.overlapping-course + .overlapping-course { margin-top: .2rem; }
.schedule-courses ul { margin: .65rem 0 0; padding: 0; list-style: none; }
.schedule-courses li { display: flex; align-items: center; justify-content: space-between; gap: .75rem; border-top: 1px solid #e6eff7; padding: .7rem 0; }
.schedule-courses li > div { min-width: 0; overflow-wrap: anywhere; }
.schedule-courses li > button { flex: none; }
.schedule-courses p { font-size: .875rem; }
.optional { display: inline; font-size: .8rem; font-weight: 400; }
@media (max-width: 40rem) {
  .schedule-controls { display: grid; grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); width: 100%; }
  .schedule-controls label { min-width: 0; }
  .schedule-controls > .schedule-button { grid-column: 1 / -1; justify-self: start; }
  .weekday-full { display: none; }
  .weekday-short { display: inline; }
  .week-table th { padding: .4rem .1rem; font-size: .75rem; }
  .week-table th:first-child { width: 1.65rem; }
  .week-table td { height: 3.5rem; padding: .1rem; }
  .single-course::before { inset: .1rem; border-left-width: 2px; border-radius: .25rem; }
  .week-course { gap: .16rem; padding: .28rem .16rem .28rem .24rem; line-height: 1.35; font-size: .73rem; }
  .week-course span, .today-label { font-size: .67rem; }
  .overlapping-course { border-left-width: 2px; border-radius: .25rem; padding-left: .14rem; }
  .schedule-button, .schedule-page input::file-selector-button, .schedule-page input:not([type=file]), .schedule-page select { min-height: 2.75rem; }
  .schedule-page input:not([type=file]), .schedule-page select, .schedule-page textarea { font-size: 1rem; }
}
@media (max-width: 24rem) {
  .schedule-controls, .schedule-fields { grid-template-columns: minmax(0, 1fr); }
  .schedule-page input[type=file] { width: 100%; }
  .week-course { font-size: .69rem; }
}
</style>
