<script setup>
import { inject, nextTick, onUnmounted, ref, watch } from 'vue'
import { api } from '../lib/api.js'

const session = inject('session')
const openAuth = inject('openAuth')
const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const maxImageSize = 5 * 1024 * 1024
const tags = ['校园', '运动', '美食', '学习', '随记']

function today() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const draft = ref({ text: '', date: today(), tag: '随记', visibility: 'private' })
const selectedImages = ref([])
const composerOpen = ref(false)
const composerButton = ref(null)
const scope = ref('mine')
const entries = ref([])
const loading = ref(false)
const saving = ref(false)
const deleting = ref('')
const loadError = ref('')
const formError = ref('')
const actionError = ref('')
const notice = ref('')
const imageDialog = ref(null)
const openedImage = ref(null)
let requestId = 0

function displayDate(value) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return `${year}年${month}月${day}日`
}

function visibilityLabel(entry) {
  if (entry.visibility === 'shared') return '站内可见'
  if (entry.visibility === 'admin') return '仅站长可见'
  return '仅自己可见'
}

async function loadEntries() {
  const id = ++requestId
  entries.value = []
  loadError.value = ''

  if (!session.user) {
    loading.value = false
    return
  }

  loading.value = true
  try {
    const result = await api(`/entries?scope=${scope.value}`)
    if (id === requestId) entries.value = result
  } catch (error) {
    if (id === requestId) loadError.value = error.message
  } finally {
    if (id === requestId) loading.value = false
  }
}

function removeImage(index) {
  const [image] = selectedImages.value.splice(index, 1)
  URL.revokeObjectURL(image.preview)
}

function clearDraft() {
  draft.value = { text: '', date: today(), tag: '随记', visibility: 'private' }
  for (const image of selectedImages.value) URL.revokeObjectURL(image.preview)
  selectedImages.value = []
}

async function closeComposer() {
  composerOpen.value = false
  await nextTick()
  composerButton.value?.focus({ preventScroll: true })
}

function toggleComposer() {
  if (saving.value || session.user?.role !== 'admin') return
  if (composerOpen.value) closeComposer()
  else composerOpen.value = true
}

function addImages(event) {
  const files = Array.from(event.target.files)
  event.target.value = ''
  if (!files.length) return

  formError.value = ''
  if (selectedImages.value.length + files.length > 3) {
    formError.value = '一条手账最多添加 3 张照片。'
    return
  }

  if (files.some(file => !imageTypes.includes(file.type) || file.size > maxImageSize)) {
    formError.value = '请选择 5 MB 以内的 JPG、PNG 或 WebP 图片。'
    return
  }

  for (const file of files) {
    selectedImages.value.push({ file, preview: URL.createObjectURL(file) })
  }
}

async function saveEntry() {
  if (saving.value) return
  if (session.user?.role !== 'admin') {
    formError.value = '手账由站长发布。'
    return
  }
  const accountId = session.user.id
  formError.value = ''
  notice.value = ''
  if (!draft.value.text.trim() && selectedImages.value.length === 0) {
    formError.value = '写下一句话，或者选一张照片。'
    return
  }

  const body = new FormData()
  body.append('text', draft.value.text.trim())
  body.append('date', draft.value.date)
  body.append('tag', draft.value.tag)
  body.append('visibility', draft.value.visibility)
  for (const image of selectedImages.value) body.append('images', image.file)

  saving.value = true
  const savedVisibility = draft.value.visibility
  try {
    await api('/entries', { method: 'POST', body })
    if (session.user?.id !== accountId) return
    clearDraft()
    notice.value = '已保存这条手账。'
    await closeComposer()
    if (scope.value === 'mine' || scope.value === savedVisibility) await loadEntries()
    else scope.value = 'mine'
  } catch (error) {
    if (session.user?.id === accountId) formError.value = error.message
  } finally {
    saving.value = false
  }
}

function canDeleteEntry(entry) {
  return entry.mine || (session.user?.role === 'admin' && ['shared', 'admin'].includes(entry.visibility))
}

async function deleteEntry(entry) {
  if (!canDeleteEntry(entry) || deleting.value) return
  const prompt = entry.mine
    ? '要删除这条手账和里面的照片吗？'
    : `要删除这条${entry.visibility === 'admin' ? '仅站长可见的手账' : '站内分享'}和里面的照片吗？`
  if (!window.confirm(prompt)) return
  const accountId = session.user.id
  actionError.value = ''
  deleting.value = entry.id
  try {
    await api(`/entries/${entry.id}`, { method: 'DELETE' })
    if (session.user?.id === accountId) await loadEntries()
  } catch (error) {
    if (session.user?.id === accountId) actionError.value = error.message
  } finally {
    deleting.value = ''
  }
}

async function showImage(image) {
  openedImage.value = image
  await nextTick()
  imageDialog.value?.showModal()
}

watch([() => session.user?.id, scope], loadEntries, { immediate: true })
watch(() => session.user?.role, role => {
  if (role && role !== 'admin') scope.value = 'shared'
}, { immediate: true })
watch(() => session.user?.id, () => {
  composerOpen.value = false
  clearDraft()
  formError.value = ''
  actionError.value = ''
  notice.value = ''
  if (imageDialog.value?.open) imageDialog.value.close()
})
onUnmounted(clearDraft)
</script>

<template>
  <section class="journal-page">
    <div class="page-head journal-heading">
      <div>
        <h1>生活手账</h1>
        <p v-if="session.user?.role === 'admin'">记下今天做过的事，也可以补记某个想留下的日子。</p>
        <p v-else>手账由站长发布；这里可以浏览站内分享的记录。</p>
      </div>
      <button
        v-if="session.ready && session.user?.role === 'admin'"
        ref="composerButton"
        class="btn journal-trigger"
        :class="composerOpen ? 'btn-outline' : 'journal-primary'"
        type="button"
        :aria-expanded="composerOpen"
        aria-controls="journal-composer"
        :aria-disabled="saving"
        @click="toggleComposer"
      >{{ composerOpen ? '收起编辑' : '记一笔' }}</button>
    </div>

    <div v-if="!session.ready" class="card journal-state" role="status">正在打开手账…</div>

    <div v-else-if="!session.user" class="card journal-state guest-state">
      <h2>把一件小事记下来</h2>
      <p>登录后，用几句话和几张照片写下你的校园日常。</p>
      <button class="btn journal-primary" type="button" @click="openAuth()">登录写手账</button>
    </div>

    <div v-else class="journal-layout">
      <p v-if="session.user?.role !== 'admin'" class="card journal-state">手账由站长发布，下面是站内分享的记录。</p>
      <form v-if="session.user?.role === 'admin'" id="journal-composer" v-show="composerOpen" class="card journal-compose" aria-labelledby="journal-compose-heading" @submit.prevent="saveEntry">
        <h2 id="journal-compose-heading">新手账</h2>
        <fieldset :disabled="saving">
          <label class="field">
            <span>今天想记些什么？</span>
            <textarea v-model="draft.text" rows="5" maxlength="1500" placeholder="今天下课后，我……"></textarea>
          </label>
          <div class="field-row">
            <label class="field">
              <span>发生日期</span>
              <input v-model="draft.date" type="date" :max="today()" required />
            </label>
            <label class="field">
              <span>标签</span>
              <select v-model="draft.tag">
                <option v-for="tag in tags" :key="tag" :value="tag">{{ tag }}</option>
              </select>
            </label>
            <label class="field">
              <span>可见范围</span>
              <select v-model="draft.visibility">
                <option value="private">仅自己可见</option>
                <option value="admin">仅站长可见</option>
                <option value="shared">分享给站内成员</option>
              </select>
            </label>
          </div>
          <div class="photo-field">
            <label class="photo-picker">
              添加照片
              <input type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="添加手账照片" @change="addImages" />
            </label>
            <span>{{ selectedImages.length }} / 3 · 每张不超过 5 MB</span>
          </div>
          <ul v-if="selectedImages.length" class="selected-photos" aria-label="待上传照片">
            <li v-for="(image, index) in selectedImages" :key="image.preview">
              <img :src="image.preview" :alt="image.file.name" />
              <button type="button" :aria-label="`移除照片 ${index + 1}`" @click="removeImage(index)">×</button>
            </li>
          </ul>
          <p v-if="formError" class="message error-message" role="alert">{{ formError }}</p>
          <div class="compose-actions">
            <button class="btn btn-quiet" type="button" @click="closeComposer">收起</button>
            <button class="btn journal-primary" type="submit">{{ saving ? '正在保存…' : '保存手账' }}</button>
          </div>
        </fieldset>
      </form>

      <p v-if="notice" class="message success-message" role="status">{{ notice }}</p>
      <div class="journal-feed">
        <div class="feed-head">
          <h2>手账时间线</h2>
          <div class="feed-switch" aria-label="查看范围">
            <button type="button" :aria-pressed="scope === 'mine'" @click="scope = 'mine'">我的记录</button>
            <button type="button" :aria-pressed="scope === 'shared'" @click="scope = 'shared'">站内分享</button>
            <button v-if="session.user?.role === 'admin'" type="button" :aria-pressed="scope === 'admin'" @click="scope = 'admin'">仅站长可见</button>
          </div>
        </div>
        <p v-if="actionError" class="message error-message" role="alert">{{ actionError }}</p>
        <div v-if="loading" class="card journal-state" role="status">正在载入手账…</div>
        <div v-else-if="loadError" class="card journal-state" role="alert">
          <p>{{ loadError }}</p>
          <button class="btn journal-secondary" type="button" @click="loadEntries">重新加载</button>
        </div>
        <div v-else-if="!entries.length" class="card journal-state empty-feed">
          <h3>{{ scope === 'mine' ? '第一条手账，等你来写' : scope === 'shared' ? '还没有站内分享' : '还没有仅站长可见的手账' }}</h3>
          <p v-if="scope === 'shared' && session.user?.role !== 'admin'">站长分享的手账会出现在这里。</p>
          <p v-else>{{ scope === 'mine' ? '从一顿饭、一场球或下课路上的晚霞开始。' : scope === 'shared' ? '在保存前把可见范围选为「分享给站内成员」，条目就会出现在这里。' : '在保存前把可见范围选为「仅站长可见」，条目就会出现在这里。' }}</p>
        </div>
        <article v-for="entry in entries" :key="entry.id" class="card journal-entry">
          <div class="entry-head">
            <div class="entry-date">
              <time :datetime="entry.date">{{ displayDate(entry.date) }}</time>
              <span v-if="entry.tag" class="entry-tag">{{ entry.tag }}</span>
            </div>
            <span class="entry-meta">{{ scope === 'shared' ? entry.author : scope === 'admin' ? `${entry.author} · ${visibilityLabel(entry)}` : visibilityLabel(entry) }}</span>
          </div>
          <p v-if="entry.text" class="entry-content">{{ entry.text }}</p>
          <div v-if="entry.images?.length" class="entry-photos" :class="{ 'single-photo': entry.images.length === 1 }">
            <button v-for="image in entry.images" :key="image.url" type="button" :aria-label="`查看大图 ${image.name}`" @click="showImage(image)">
              <img :src="image.url" :alt="image.name" loading="lazy" />
            </button>
          </div>
          <div v-if="canDeleteEntry(entry)" class="entry-actions">
            <button type="button" :disabled="Boolean(deleting)" @click="deleteEntry(entry)">{{ deleting === entry.id ? '正在删除…' : entry.mine ? '删除' : '删除分享' }}</button>
          </div>
        </article>
      </div>
    </div>

    <dialog ref="imageDialog" class="photo-dialog" aria-label="照片预览" @close="openedImage = null">
      <button type="button" aria-label="关闭照片预览" @click="imageDialog.close()">×</button>
      <img v-if="openedImage" :src="openedImage.url" :alt="openedImage.name" />
    </dialog>
  </section>
</template>

<style scoped>
.journal-page { width: min(100%, 850px); margin-inline: auto; }
.journal-heading { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 12px 20px; }
.journal-trigger { flex: none; min-height: 44px; }
.journal-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.journal-layout h2, .journal-state h2, .empty-feed h3 { margin: 0; }
.journal-compose { padding: 24px; }
.journal-compose h2, .feed-head h2 { font-size: 1.25rem; color: #193a57; }
.journal-compose fieldset {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
  margin: 18px 0 0;
  padding: 0;
  border: 0;
}
.field { display: grid; gap: 6px; color: #29465e; font-size: .875rem; font-weight: 600; min-width: 0; }
.field input, .field select, .field textarea {
  display: block;
  width: 100%;
  min-width: 0;
  padding: 10px 11px;
  color: #16324b;
  background: #f8fbff;
  border: 1px solid #cbdceb;
  border-radius: 8px;
  font: inherit;
  font-weight: 400;
}
.field textarea { resize: vertical; min-height: 104px; }
.field :is(input, select, textarea):focus-visible { outline: 2px solid #3775a6; outline-offset: 1px; }
.field-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.compose-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.photo-field { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; color: #4a6984; font-size: .875rem; }
.photo-picker { position: relative; display: inline-flex; align-items: center; padding: 8px 11px; border: 1px dashed #6897be; border-radius: 8px; color: #23587d; font-weight: 650; background: #eef7ff; }
.photo-picker:focus-within { outline: 2px solid #3775a6; outline-offset: 2px; }
.photo-picker input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.selected-photos { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; padding: 0; margin: 0; }
.selected-photos li { position: relative; width: 68px; height: 68px; }
.selected-photos img { width: 100%; height: 100%; object-fit: cover; border-radius: 8px; display: block; }
.selected-photos button, .photo-dialog > button { border: 0; background: #193951; color: #fff; border-radius: 50%; cursor: pointer; }
.selected-photos button { position: absolute; top: 3px; right: 3px; width: 24px; height: 24px; font-size: 16px; line-height: 1; }
.journal-primary { color: #fff; background: #275f8b; align-self: start; width: fit-content; }
.journal-primary:hover { background: #1e4e74; }
.journal-secondary { color: #204e74; background: #e6f2ff; }
.journal-feed { min-width: 0; display: grid; gap: 14px; }
.feed-head { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; margin-bottom: 2px; }
.feed-switch { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 3px; background: #e8f2fd; padding: 4px; border-radius: 10px; }
.feed-switch button { padding: 7px 10px; display: block; border: 0; border-radius: 7px; background: transparent; color: #355a7a; font: inherit; font-size: .875rem; cursor: pointer; }
.feed-switch button[aria-pressed="true"] { background: #fff; color: #164c75; font-weight: 650; box-shadow: 0 1px 3px #173c6220; }
.journal-state { padding: 26px; color: #49647e; }
.journal-state h2, .journal-state h3 { color: #193a57; }
.journal-state p { margin: 7px 0 0; }
.journal-state .btn { margin-top: 15px; }
.guest-state { padding: clamp(24px, 5vw, 48px); background: linear-gradient(125deg, #fff, #e8f4ff); }
.journal-entry { position: relative; padding: 19px 21px; border-inline-start: 3px solid #91b8dc; }
.entry-head, .entry-date { display: flex; gap: 9px; align-items: center; flex-wrap: wrap; }
.entry-head { justify-content: space-between; }
.entry-date time { color: #183a58; font-size: .9375rem; font-weight: 700; }
.entry-tag { max-width: 100%; overflow-wrap: anywhere; color: #275b84; background: #e8f4ff; border-radius: 999px; padding: 3px 8px; font-size: .8125rem; }
.entry-meta { color: #4b6680; font-size: .8125rem; overflow-wrap: anywhere; }
.entry-content { margin: 12px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: #223b52; }
.entry-photos { display: grid; grid-template-columns: repeat(auto-fit, minmax(84px, 1fr)); gap: 8px; margin-top: 12px; max-width: 600px; }
.entry-photos.single-photo { grid-template-columns: minmax(0, 280px); }
.entry-photos button { display: block; padding: 0; border: 0; background: #eef5fc; overflow: hidden; border-radius: 9px; cursor: zoom-in; }
.entry-photos img { width: 100%; display: block; aspect-ratio: 1; object-fit: cover; }
.single-photo img { aspect-ratio: 4 / 3; }
.entry-actions { margin: 12px 0 0; display: flex; justify-content: end; }
.entry-actions button { border: 0; color: #7c3c45; background: transparent; cursor: pointer; padding: 5px; font: inherit; font-size: .875rem; }
.entry-actions button:hover { text-decoration: underline; }
.message { font-size: .875rem; margin: 0; }
.error-message { color: #9b2f3e; }
.success-message { color: #23603e; }
.photo-dialog {
  padding: 8px;
  border: 0;
  border-radius: 13px;
  overflow: hidden;
  min-width: 68px;
  min-height: 68px;
  max-width: min(calc(100vw - 24px), 900px);
  max-height: calc(100vh - 24px);
  max-height: calc(100dvh - 24px);
  margin: auto;
}
.photo-dialog::backdrop { background: rgb(14 29 46 / .78); }
.photo-dialog img {
  display: block;
  width: auto;
  height: auto;
  max-width: min(calc(100vw - 40px), 884px);
  max-height: calc(100vh - 40px);
  max-height: calc(100dvh - 40px);
  margin-inline: auto;
  object-fit: contain;
  border-radius: 8px;
}
.photo-dialog > button { position: absolute; top: 12px; right: 12px; width: 44px; height: 44px; font-size: 22px; }
@media (max-width: 760px) {
  .journal-compose, .journal-entry, .journal-state { padding: 16px; }
}
@media (max-width: 440px) {
  .field-row { grid-template-columns: minmax(0, 1fr); }
  .field :is(input, select, textarea) { min-height: 44px; font-size: 1rem; }
  .field input[type=date]::-webkit-date-and-time-value { text-align: left; }
  .photo-picker, .feed-switch button { min-height: 44px; }
  .entry-photos { grid-template-columns: repeat(auto-fit, minmax(min(100%, 70px), 1fr)); }
  .entry-photos.single-photo { grid-template-columns: minmax(0, 1fr); }
  .selected-photos button { width: 32px; height: 32px; }
}
</style>
