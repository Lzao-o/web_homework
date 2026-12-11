<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ResourceMarkdown from '../components/ResourceMarkdown.vue'
import { api } from '../lib/api.js'

const session = inject('session')
const openAuth = inject('openAuth')
const canManage = computed(() => session.user?.role === 'admin')
const fileExtensions = {
  markdown: ['md', 'markdown'],
  image: ['jpg', 'jpeg', 'png', 'webp'],
  video: ['mp4', 'webm'],
  download: ['pdf', 'txt', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'],
}
const toAccept = extensions => extensions.map(extension => `.${extension}`).join(',')
const accept = toAccept(Object.values(fileExtensions).flat())
const mediaAccept = toAccept([...fileExtensions.image, ...fileExtensions.video])
const maxAssets = 8

const resources = ref([])
const resourceGrid = ref(null)
const draft = ref({ title: '', course: '', url: '' })
const attachment = ref(null)
const mediaAttachments = ref([])
const composerOpen = ref(false)
const composerButton = ref(null)
const search = ref('')
const loading = ref(false)
const saving = ref(false)
const deleting = ref('')
const loadError = ref('')
const formError = ref('')
const actionError = ref('')
const notice = ref('')
const markdownDialog = ref(null)
const imageDialog = ref(null)
const reading = ref(null)
const markdownText = ref('')
const markdownLoading = ref(false)
const markdownError = ref('')
const imagePreview = ref(null)
let markdownRequest
let requestId = 0

const attachingMarkdown = computed(() => fileKind(attachment.value?.name) === 'markdown')

const courses = computed(() => {
  const names = resources.value.map(resource => resource.course).filter(Boolean)
  return [...new Set(names)].sort((first, second) => first.localeCompare(second, 'zh-CN'))
})

const filteredResources = computed(() => {
  const query = search.value.trim().toLowerCase()
  return resources.value.filter(resource => {
    const assetNames = (resource.assets || []).map(asset => asset.name)
    const searchText = [resource.title, resource.course, resource.file?.name, resource.url, ...assetNames].join(' ').toLowerCase()
    return searchText.includes(query)
  })
})

function fileKind(name) {
  const extension = name?.toLowerCase().match(/\.([^.]+)$/u)?.[1]
  return Object.keys(fileExtensions).find(kind => fileExtensions[kind].includes(extension))
}

const documentLabels = {
  pdf: 'PDF',
  doc: 'Word',
  docx: 'Word',
  ppt: 'PPT',
  pptx: 'PPT',
  xls: 'Excel',
  xlsx: 'Excel',
  txt: 'TXT',
}

function resourceFormat(resource) {
  if (!resource.file) return { key: 'link', label: '链接', short: 'LINK' }
  const kind = resource.file.kind || fileKind(resource.file.name) || 'download'
  if (kind === 'markdown') return { key: 'note', label: 'Markdown', short: 'MD' }
  if (kind === 'image') return { key: 'image', label: '图片', short: 'IMG' }
  if (kind === 'video') return { key: 'video', label: '视频', short: 'VIDEO' }
  const extension = resource.file.name?.toLowerCase().match(/\.([^.]+)$/u)?.[1] || ''
  return { key: 'doc', label: documentLabels[extension] || '文档', short: (extension || 'file').toUpperCase() }
}

function hostOf(value) {
  try {
    return new URL(value).hostname.replace(/^www\./u, '')
  } catch {
    return ''
  }
}

let masonryFrame = 0
let masonryObserver
let observedGridWidth = 0

function scheduleMasonry() {
  cancelAnimationFrame(masonryFrame)
  masonryFrame = requestAnimationFrame(layoutMasonry)
}

function onGridResize(entries) {
  const width = entries[0]?.contentRect.width || 0
  if (Math.abs(width - observedGridWidth) > 0.5) {
    observedGridWidth = width
    scheduleMasonry()
  }
}

function layoutMasonry() {
  const grid = resourceGrid.value
  if (!grid) return
  const cards = [...grid.children].filter(child => child.classList.contains('resource-item'))
  if (!cards.length) return

  const width = grid.clientWidth
  if (!width) return
  const gap = width < 700 ? 10 : 14
  const columns = width < 700 ? 1 : width < 1040 ? 2 : 3
  const cardWidth = Math.max(1, Math.floor((width - gap * (columns - 1)) / columns))
  const heights = Array(columns).fill(0)

  grid.classList.add('is-masonry')
  for (const card of cards) {
    card.style.width = `${cardWidth}px`
    const height = card.getBoundingClientRect().height
    const column = heights.indexOf(Math.min(...heights))
    card.style.transform = `translate3d(${column * (cardWidth + gap)}px, ${heights[column]}px, 0)`
    heights[column] += height + gap
  }
  grid.style.height = `${Math.max(...heights) - gap}px`
}

watch(filteredResources, () => nextTick(scheduleMasonry))
watch(composerOpen, () => nextTick(scheduleMasonry))
watch(resourceGrid, (grid, previous) => {
  if (previous) masonryObserver?.unobserve(previous)
  if (grid) masonryObserver?.observe(grid)
  nextTick(scheduleMasonry)
})

onMounted(() => {
  window.addEventListener('resize', scheduleMasonry)
  if (typeof ResizeObserver !== 'undefined') {
    masonryObserver = new ResizeObserver(onGridResize)
    if (resourceGrid.value) masonryObserver.observe(resourceGrid.value)
  }
  document.fonts?.ready.then(scheduleMasonry)
  nextTick(scheduleMasonry)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(masonryFrame)
  masonryObserver?.disconnect()
  window.removeEventListener('resize', scheduleMasonry)
})

function resourceFile(file) {
  if (!file) return null
  const kind = file.kind || fileKind(file.name) || 'download'
  const inline = typeof file.url === 'string' && file.url.startsWith('/api/files/')
    ? `${file.url.split('?')[0]}?preview=1`
    : ''
  return { ...file, kind, previewUrl: file.previewUrl || (kind === 'download' ? '' : inline) }
}

function safeLink(value) {
  if (!value) return ''
  try {
    const link = new URL(value)
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) return ''
    return link.href
  } catch {
    return ''
  }
}

async function loadResources() {
  const id = ++requestId
  resources.value = []
  loadError.value = ''
  if (!session.user) {
    loading.value = false
    return
  }

  loading.value = true
  try {
    const result = await api('/resources')
    if (id === requestId) resources.value = result.map(item => {
      const file = resourceFile(item.file)
      const assets = (item.assets || []).map(resourceFile)
      const resource = { ...item, file, assets }
      return { ...resource, format: resourceFormat(resource) }
    })
  } catch (error) {
    if (id === requestId) loadError.value = error.message
  } finally {
    if (id === requestId) loading.value = false
  }
}

function chooseFile(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  formError.value = ''
  const kind = fileKind(file.name)
  if (!kind) {
    formError.value = '请选择 Markdown、图片、MP4、WebM 或常见文档。'
    return
  }
  attachment.value = file
  if (kind !== 'markdown') mediaAttachments.value = []
}

function removeFile() {
  attachment.value = null
  mediaAttachments.value = []
  formError.value = ''
}

function chooseAssets(event) {
  const selected = Array.from(event.target.files || [])
  event.target.value = ''
  if (!selected.length) return

  formError.value = ''
  for (const file of selected) {
    const kind = fileKind(file.name)
    if (kind !== 'image' && kind !== 'video') {
      formError.value = '附带文件仅支持 JPG、PNG、WebP 图片或 MP4、WebM 视频。'
      return
    }
  }

  const combined = [...mediaAttachments.value, ...selected]
  if (combined.length > maxAssets) {
    formError.value = `最多附带 ${maxAssets} 个文件。`
    return
  }
  if (new Set(combined.map(file => file.name.toLowerCase())).size < combined.length) {
    formError.value = '附带文件需要使用不同的文件名，才能正确引用。'
    return
  }
  mediaAttachments.value = combined
}

function removeAsset(index) {
  mediaAttachments.value.splice(index, 1)
  formError.value = ''
}

async function closeComposer() {
  composerOpen.value = false
  await nextTick()
  composerButton.value?.focus({ preventScroll: true })
}

function toggleComposer() {
  if (saving.value) return
  if (composerOpen.value) closeComposer()
  else composerOpen.value = true
}

async function saveResource() {
  if (!canManage.value || saving.value) return
  const accountId = session.user.id
  formError.value = ''
  notice.value = ''
  const title = draft.value.title.trim()
  const url = draft.value.url.trim()
  if (!title) {
    formError.value = '请填写资料名称。'
    return
  }
  if (url && !safeLink(url)) {
    formError.value = '链接需要以 https:// 或 http:// 开头。'
    return
  }
  if (!url && !attachment.value) {
    formError.value = '请选择附件或填写资料链接。'
    return
  }

  const body = new FormData()
  body.append('title', title)
  body.append('course', draft.value.course.trim())
  body.append('url', url)
  if (attachment.value) body.append('file', attachment.value)
  if (attachingMarkdown.value) {
    for (const asset of mediaAttachments.value) body.append('assets', asset)
  }
  saving.value = true
  try {
    await api('/resources', { method: 'POST', body })
    if (session.user?.id !== accountId) return
    draft.value = { title: '', course: '', url: '' }
    removeFile()
    search.value = ''
    notice.value = '资料已保存。'
    await closeComposer()
    await loadResources()
  } catch (error) {
    if (session.user?.id === accountId) formError.value = error.message
  } finally {
    saving.value = false
  }
}

async function deleteResource(resource) {
  if (!canManage.value || deleting.value || !window.confirm(`要删除「${resource.title}」吗？`)) return
  const accountId = session.user.id
  actionError.value = ''
  deleting.value = resource.id
  try {
    await api(`/resources/${resource.id}`, { method: 'DELETE' })
    if (session.user?.id !== accountId) return
    await loadResources()
  } catch (error) {
    if (session.user?.id === accountId) actionError.value = error.message
  } finally {
    deleting.value = ''
  }
}

function resetReader() {
  markdownRequest?.abort()
  markdownRequest = null
  reading.value = null
  markdownText.value = ''
  markdownLoading.value = false
  markdownError.value = ''
}

function onReaderClose() {
  if (!markdownDialog.value?.open) resetReader()
}

async function readMarkdown(resource) {
  if (!resource.file?.previewUrl) return
  resetReader()
  reading.value = resource
  markdownLoading.value = true
  const request = new AbortController()
  markdownRequest = request
  await nextTick()
  if (request.signal.aborted) return
  if (!markdownDialog.value?.open) markdownDialog.value?.showModal()
  try {
    const response = await fetch(resource.file.previewUrl, { signal: request.signal })
    if (!response.ok) throw new Error('暂时无法读取这个文件，可以下载后查看。')
    const source = await response.text()
    if (markdownRequest === request) markdownText.value = source
  } catch {
    if (markdownRequest === request) markdownError.value = '暂时无法读取这个文件，可以下载后查看。'
  } finally {
    if (markdownRequest === request) markdownLoading.value = false
  }
}

async function showImage(image) {
  if (!image?.url) return
  imagePreview.value = image
  await nextTick()
  if (!imageDialog.value?.open) imageDialog.value?.showModal()
}

function onImageClose() {
  if (!imageDialog.value?.open) imagePreview.value = null
}

watch(() => session.user?.id, () => {
  composerOpen.value = false
  draft.value = { title: '', course: '', url: '' }
  removeFile()
  search.value = ''
  actionError.value = ''
  notice.value = ''
  imageDialog.value?.close()
  markdownDialog.value?.close()
  resetReader()
  loadResources()
}, { immediate: true })
onBeforeUnmount(resetReader)
</script>

<template>
  <section>
    <div class="page-head resources-heading">
      <div>
        <h1>学习资料库</h1>
        <p>查找笔记、课件和学习链接。</p>
      </div>
      <button
        v-if="session.ready && canManage"
        ref="composerButton"
        class="btn resource-trigger"
        :class="composerOpen ? 'btn-outline' : 'resource-primary'"
        type="button"
        :aria-expanded="composerOpen"
        aria-controls="resource-composer"
        :aria-disabled="saving"
        @click="toggleComposer"
      >{{ composerOpen ? '收起编辑' : '添加资料' }}</button>
    </div>

    <div v-if="!session.ready" class="card resource-state" role="status">正在打开资料库…</div>

    <div v-else-if="!session.user" class="card resource-state resource-guest">
      <h2>课程资料</h2>
      <p>登录后可以搜索和下载站内的学习资料。</p>
      <button class="btn resource-primary" type="button" @click="openAuth()">登录查看资料</button>
    </div>

    <div v-else class="resources-layout">
      <form v-if="canManage" v-show="composerOpen" id="resource-composer" class="card resource-compose" aria-labelledby="resource-compose-heading" @submit.prevent="saveResource">
        <h2 id="resource-compose-heading">新资料</h2>
        <fieldset :disabled="saving">
          <label class="resource-field">
            <span>资料名称</span>
            <input v-model="draft.title" maxlength="100" placeholder="例如：数据库原理期末复习" required />
          </label>
          <label class="resource-field">
            <span>课程</span>
            <input v-model="draft.course" maxlength="60" list="resource-course-names" placeholder="例如：数据库原理" />
            <datalist id="resource-course-names">
              <option v-for="course in courses" :key="course" :value="course"></option>
            </datalist>
          </label>
          <label class="resource-field resource-full">
            <span>资料链接</span>
            <input v-model="draft.url" type="url" maxlength="2048" placeholder="https://" />
          </label>
          <div class="resource-field resource-full">
            <span>主文件</span>
            <label class="resource-picker">
              {{ attachment ? '更换文件' : '选择文件' }}
              <input type="file" :accept="accept" aria-label="选择资料附件" @change="chooseFile" />
            </label>
            <span v-if="!attachment" class="file-hint">支持 Markdown、图片、MP4/WebM 视频和常见文档；单份资料大小不限，受服务器磁盘容量限制。</span>
            <div v-else class="selected-file">
              <span>{{ attachment.name }}</span>
              <button type="button" aria-label="移除主文件" @click="removeFile">移除</button>
            </div>
          </div>
          <div v-if="attachingMarkdown" class="resource-field resource-full">
            <span>Markdown 附带的图片和视频</span>
            <label class="resource-picker">
              添加媒体文件
              <input type="file" :accept="mediaAccept" multiple aria-label="选择 Markdown 使用的图片或视频" @change="chooseAssets" />
            </label>
            <p class="file-hint">用文件名引用，例如 <code>![说明](截图.png)</code> 或 <code>[视频](演示.mp4)</code>。最多 {{ maxAssets }} 个。</p>
            <ul v-if="mediaAttachments.length" class="selected-assets" aria-label="已选媒体文件">
              <li v-for="(asset, index) in mediaAttachments" :key="asset.name" class="selected-file">
                <span>{{ asset.name }}</span>
                <button type="button" :aria-label="`移除 ${asset.name}`" @click="removeAsset(index)">移除</button>
              </li>
            </ul>
          </div>
          <p v-if="formError" class="resource-message error-message resource-full" role="alert">{{ formError }}</p>
          <div class="resource-actions resource-full">
            <button class="btn btn-quiet" type="button" @click="closeComposer">收起</button>
            <button class="btn resource-primary" type="submit">{{ saving ? '正在保存…' : '保存资料' }}</button>
          </div>
        </fieldset>
      </form>

      <p v-if="notice" class="resource-message success-message" role="status">{{ notice }}</p>
      <div class="resource-list">
        <label class="resource-field resource-search">
          <span>搜索资料</span>
          <input v-model="search" type="search" placeholder="名称、课程或文件名" />
        </label>
        <p v-if="actionError" class="resource-message error-message" role="alert">{{ actionError }}</p>
        <div v-if="loading" class="card resource-state" role="status">正在载入资料…</div>
        <div v-else-if="loadError" class="card resource-state" role="alert">
          <p>{{ loadError }}</p>
          <button class="btn resource-secondary" type="button" @click="loadResources">重新加载</button>
        </div>
        <div v-else-if="!filteredResources.length" class="card resource-state">
          <h2>{{ resources.length ? '没有符合条件的资料' : '资料库里还没有内容' }}</h2>
          <p>{{ resources.length ? '试试换个关键词。' : canManage ? '可以先添加一份笔记或课程链接。' : '管理员添加的资料会出现在这里。' }}</p>
        </div>
        <div v-else class="resource-grid" ref="resourceGrid">
          <article v-for="resource in filteredResources" :key="resource.id" class="card resource-item" :class="`resource-item--${resource.format.key}`">
            <div class="resource-item-head">
              <div class="resource-badges">
                <span class="course-tag">{{ resource.course || '未分类' }}</span>
                <span class="resource-type" :class="`resource-type--${resource.format.key}`">{{ resource.format.label }}</span>
              </div>
              <button v-if="canManage" type="button" class="delete-resource" :disabled="Boolean(deleting)" :aria-label="`删除 ${resource.title}`" @click="deleteResource(resource)">{{ deleting === resource.id ? '删除中…' : '删除' }}</button>
            </div>
            <h2 :title="resource.title">{{ resource.title }}</h2>
            <p v-if="resource.file" class="resource-file-name" :title="resource.file.name">{{ resource.file.name }}</p>
            <p v-else-if="resource.url" class="resource-file-name" :title="hostOf(resource.url)">{{ hostOf(resource.url) }}</p>
            <p v-if="resource.format.key === 'note' && resource.assets.length" class="resource-assets-note">附 {{ resource.assets.length }} 个媒体文件</p>
            <div v-if="resource.format.key === 'doc'" class="resource-doc-tile" aria-hidden="true">{{ resource.format.short }}</div>
            <div v-if="resource.format.key === 'link'" class="resource-link-tile" aria-hidden="true">
              <span class="resource-link-arrow">↗</span>
              <span>外部链接</span>
            </div>
            <button
              v-if="resource.file?.kind === 'image' && resource.file.previewUrl"
              class="resource-thumbnail"
              type="button"
              :aria-label="`放大图片 ${resource.title}`"
              @click="showImage({ url: resource.file.previewUrl, alt: resource.title })"
            >
              <img :src="resource.file.previewUrl" :alt="resource.title" loading="lazy" @load="scheduleMasonry" />
            </button>
            <video
              v-else-if="resource.file?.kind === 'video' && resource.file.previewUrl"
              class="resource-video"
              :src="resource.file.previewUrl"
              :aria-label="resource.title"
              controls
              playsinline
              preload="none"
              @loadedmetadata="scheduleMasonry"
            >
              可下载该视频后观看。
            </video>
            <div class="resource-item-actions">
              <button v-if="resource.file?.kind === 'markdown' && resource.file.previewUrl" class="btn resource-primary" type="button" @click="readMarkdown(resource)">阅读内容</button>
              <a v-if="safeLink(resource.url)" class="btn resource-secondary" :href="safeLink(resource.url)" target="_blank" rel="noopener noreferrer">打开链接</a>
              <a v-if="resource.file" class="btn resource-secondary" :href="resource.file.url" :download="resource.file.name">下载附件</a>
            </div>
          </article>
        </div>
      </div>
    </div>

    <dialog ref="markdownDialog" class="resource-dialog markdown-dialog" aria-labelledby="resource-reader-title" @close="onReaderClose">
      <template v-if="reading">
        <header class="preview-header">
          <h2 id="resource-reader-title">{{ reading.title }}</h2>
          <button class="close-button preview-close" type="button" aria-label="关闭 Markdown 阅读" @click="markdownDialog.close()">×</button>
        </header>
        <div class="preview-body">
          <p v-if="markdownLoading" role="status">正在读取 Markdown…</p>
          <p v-else-if="markdownError" class="error-message" role="alert">{{ markdownError }}</p>
          <ResourceMarkdown v-else-if="markdownText.trim()" :source="markdownText" :assets="reading.assets" @zoom="showImage" />
          <p v-else>这份 Markdown 暂无内容。</p>

          <details v-if="reading.assets.length" class="preview-assets">
            <summary>附带文件（{{ reading.assets.length }}）</summary>
            <ul>
              <li v-for="asset in reading.assets" :key="asset.url"><a :href="asset.url" :download="asset.name">{{ asset.name }}</a></li>
            </ul>
          </details>
          <a class="preview-download" :href="reading.file.url" :download="reading.file.name">下载原文件</a>
        </div>
      </template>
    </dialog>
    <dialog ref="imageDialog" class="resource-dialog image-dialog" aria-label="图片预览" @close="onImageClose">
      <header class="preview-header">
        <h2>{{ imagePreview?.alt || '图片预览' }}</h2>
        <button class="close-button preview-close" type="button" aria-label="关闭图片预览" @click="imageDialog.close()">×</button>
      </header>
      <img v-if="imagePreview" :src="imagePreview.url" :alt="imagePreview.alt || '资料图片'" />
    </dialog>
  </section>
</template>

<style scoped>
.resources-heading { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 12px 20px; }
.resource-trigger { flex: none; min-height: 44px; }
.resources-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.resource-compose { padding: 24px; }
.resource-compose h2, .resource-state h2, .resource-item h2 { margin: 0; color: #193a57; font-size: 1.125rem; }
.resource-compose fieldset { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; min-width: 0; margin: 18px 0 0; padding: 0; border: 0; }
.resource-full { grid-column: 1 / -1; }
.resource-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.resource-field { display: grid; gap: 6px; min-width: 0; color: #29465e; font-size: .875rem; font-weight: 600; }
.resource-field input:not([type=file]) {
  display: block;
  width: 100%;
  min-width: 0;
  padding: 10px 11px;
  background: #f8fbff;
  color: #16324b;
  border: 1px solid #cbdceb;
  border-radius: 8px;
  font: inherit;
  font-weight: 400;
}
.resource-field input:focus-visible { outline: 2px solid #3775a6; outline-offset: 1px; }
.resource-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 8px 11px;
  border: 1px dashed #6897be;
  border-radius: 8px;
  color: #23587d;
  background: #eef7ff;
}
.resource-picker:focus-within { outline: 2px solid #3775a6; outline-offset: 2px; }
.resource-picker input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.file-hint { color: #4a6984; font-weight: 400; overflow-wrap: anywhere; }
.file-hint code { color: #225a86; }
.selected-assets { display: grid; gap: 6px; list-style: none; margin: 0; padding: 0; }
.selected-file { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #eff6fc; border: 1px solid #dce9f4; border-radius: 8px; padding: 7px 9px; }
.selected-file span { overflow-wrap: anywhere; min-width: 0; }
.selected-file button, .delete-resource { border: 0; color: #7c3c45; background: transparent; cursor: pointer; padding: 4px; flex-shrink: 0; font: inherit; font-size: .875rem; }
.selected-file button:hover, .delete-resource:hover { text-decoration: underline; }
.resource-primary { color: #fff; background: #275f8b; align-self: start; width: fit-content; }
.resource-primary:hover { background: #1e4e74; }
.resource-secondary { color: #204e74; background: #e6f2ff; text-decoration: none; }
.resource-list { display: grid; gap: 16px; min-width: 0; }
.resource-search { width: min(100%, 34rem); }
.resource-state { padding: 26px; color: #49647e; }
.resource-state p { margin: 7px 0 0; }
.resource-state .btn { margin-top: 15px; }
.resource-guest { padding: clamp(24px, 5vw, 48px); background: linear-gradient(125deg, #fff, #e8f4ff); }
.resource-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 14px;
}
.resource-grid.is-masonry { display: block; position: relative; }
.resource-grid.is-masonry .resource-item { position: absolute; top: 0; left: 0; margin: 0; }
.resource-item { padding: 16px; display: flex; flex: 1 1 280px; flex-direction: column; gap: 8px; min-width: 0; height: auto; overflow: hidden; }
.resource-grid.is-masonry .resource-item { flex: none; }
.resource-item h2 { margin: 0; font-size: 1.2rem; line-height: 1.25; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.resource-item--note { background: linear-gradient(180deg, #fff, #f7fbff); }
.resource-item--link { background: linear-gradient(180deg, #fff, #f8fafc); }
.resource-item--video { background: linear-gradient(165deg, #fff, #f2f7fd); }
.resource-item--image { background: linear-gradient(165deg, #fff, #f4fafb); }
.resource-item-head { display: flex; justify-content: space-between; align-items: start; gap: 8px; min-height: 24px; }
.resource-badges { display: flex; flex-wrap: nowrap; gap: 4px; min-width: 0; flex: 1; overflow: hidden; }
.resource-type { flex: none; border-radius: 999px; padding: 2px 6px; font-size: .7rem; font-weight: 650; }
.resource-type--note { color: #1e5b42; background: #e8f6ee; }
.resource-type--doc { color: #7a4a16; background: #fff2df; }
.resource-type--image { color: #1d5f63; background: #e6f7f7; }
.resource-type--video { color: #3b3f7a; background: #eef0ff; }
.resource-type--link { color: #3f5268; background: #eef3f8; }
.resource-doc-tile { display: grid; place-items: center; flex: 0 0 auto; min-height: 72px; border: 1px solid #dce9f4; border-radius: 10px; background: linear-gradient(135deg, #f7fbff, #eef5fc); color: #2d5c82; font-size: .95rem; font-weight: 700; letter-spacing: .1em; }
.resource-link-tile { display: flex; flex: 0 0 auto; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-height: 64px; border-radius: 10px; background: linear-gradient(135deg, #f7fbff, #edf4fb); color: #3f5268; font-size: .72rem; font-weight: 650; letter-spacing: .08em; }
.resource-link-arrow { color: #2d5c82; font-size: 1.35rem; line-height: 1; }
.resource-assets-note { margin: 0; color: #4b6680; font-size: .8rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.course-tag { min-width: 0; max-width: 100%; color: #275b84; background: #e8f4ff; border-radius: 999px; padding: 2px 7px; font-size: .78rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.resource-file-name { color: #4b6680; font-size: .84rem; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.resource-thumbnail, .resource-video { width: 100%; border-radius: 10px; overflow: hidden; }
.resource-thumbnail { display: block; aspect-ratio: 4 / 3; padding: 0; background: #eff5fc; border: 1px solid #dae7f4; cursor: zoom-in; }
.resource-thumbnail img { width: 100%; height: 100%; object-fit: contain; }
.resource-video { aspect-ratio: 16 / 9; height: auto; background: #172f49; object-fit: contain; }
.resource-item-actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 0; padding-top: 2px; }
.resource-item-actions .btn { font-size: .875rem; }
.resource-message { font-size: .875rem; margin: 0; }
.error-message { color: #9b2f3e; }
.success-message { color: #23603e; }
.resource-dialog {
  width: min(52rem, calc(100% - 24px));
  max-width: calc(100% - 24px);
  max-height: calc(100vh - 24px);
  max-height: calc(100dvh - 24px);
  margin: auto;
  padding: 0;
  border: 1px solid #d4e3f1;
  border-radius: 16px;
  color: #183957;
  background: #fff;
  box-shadow: 0 12px 55px #102b4350;
  overscroll-behavior: contain;
}
.resource-dialog::backdrop { background: rgb(14 29 46 / .64); }
.resource-dialog .preview-header {
  position: sticky;
  z-index: 1;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 64px;
  padding: 8px clamp(14px, 4vw, 28px);
  background: #fff;
  border-bottom: 1px solid #e0ebf6;
}
.preview-header h2 { min-width: 0; margin: 0; font-size: clamp(1rem, 3.5vw, 1.35rem); overflow-wrap: anywhere; }
.preview-close { flex: none; width: 44px; height: 44px; }
.preview-body { padding: clamp(14px, 4vw, 28px); min-width: 0; overflow-wrap: anywhere; }
.preview-assets { margin-top: 24px; padding: 10px 12px; border-radius: 8px; background: #f0f6fd; }
.preview-assets summary { cursor: pointer; padding-block: 2px; font-size: .9rem; font-weight: 650; }
.preview-assets ul { padding-inline-start: 20px; padding-top: 4px; }
.preview-assets a, .preview-download { color: #215b91; text-decoration: underline; text-underline-offset: .18em; }
.preview-download { display: inline-block; margin-top: 20px; font-weight: 650; font-size: .875rem; }
.image-dialog { width: max-content; min-width: min(12rem, 100%); }
.image-dialog img { display: block; width: auto; height: auto; max-width: min(64rem, calc(100vw - 26px)); max-height: calc(100vh - 104px); max-height: calc(100dvh - 104px); object-fit: contain; margin: auto; }
@media (max-width: 760px) {
  .resource-compose, .resource-state { padding: 16px; }
  .resource-grid { gap: 10px; }
  .resource-item { padding: 14px; }
}
@media (max-width: 440px) {
  .resource-compose fieldset { grid-template-columns: minmax(0, 1fr); }
  .resource-field input:not([type=file]) { min-height: 44px; font-size: 1rem; }
  .resource-picker, .resource-item-actions .btn { min-height: 44px; }
}
</style>
