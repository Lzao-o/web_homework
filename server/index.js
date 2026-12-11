import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import express from 'express'
import multer from 'multer'
import { openStore } from './store.js'
import { mountAuth, prepareAdmin, responseError } from './auth.js'
import { createFiles, uploadImages, uploadResource } from './files.js'
import { aiConfigured, mountAi } from './ai.js'

const store = await openStore(process.env.DEMO_MODE === 'true' ? '' : process.env.MONGODB_URI?.trim())
const administrator = await prepareAdmin(store)
const files = createFiles(store)
const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' })
if (administrator && store.mode === 'demo') await seedDemo(administrator)
const app = express()
const api = express.Router()

app.disable('x-powered-by')
app.use('/api', api)
api.use(express.json({ limit: '256kb' }))
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
api.get('/health', (req, res) => res.json({ mode: store.mode, aiConfigured }))
mountAuth(api, store, seedDemo)
api.use(['/courses', '/tasks', '/resources', '/ai'], (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.user.role === 'admin') return next()
  next(responseError(403, '只有站长可以进行此操作。'))
})
mountAi(api, store)

function field(value, label, max, required = false) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (required && !text) throw responseError(400, `请填写${label}。`)
  if (text.length > max) throw responseError(400, `${label}不能超过 ${max} 个字符。`)
  return text
}

function number(value, label, max) {
  const integer = typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : value
  if (!Number.isInteger(integer) || integer < 1 || integer > max) {
    throw responseError(400, `${label}应为 1–${max} 的整数。`)
  }
  return integer
}

function date(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    throw responseError(400, `请选择${label}。`)
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw responseError(400, `${label}无效。`)
  }
  return value
}

function publicRecord({ ownerId, createdAt, signature, ...fields }) {
  return fields
}

function own(req) {
  return { ownerId: req.user.id }
}

function siteContent(req) {
  return administrator ? { ownerId: administrator.id } : own(req)
}

function publicEntry(item, user) {
  const { author, text, date, tag, visibility, id, images } = item
  return { id, author, text, date, tag, visibility, images: images.map(files.publicFile), mine: item.ownerId === user.id }
}

function publicResource(item) {
  const { id, title, course, url, file, assets = [] } = item
  return { id, title, course, url, file: file ? files.publicResourceFile(file) : null, assets: assets.map(files.publicResourceFile) }
}

function courseFields(body = {}) {
  const name = field(body.name, '课程名称', 80, true)
  const day = number(body.day, '星期', 7)
  const start = number(body.start, '起始节次', 12)
  const end = number(body.end, '结束节次', 12)
  if (start > end) throw responseError(400, '结束节次不能早于起始节次。')
  const weeks = field(body.weeks, '上课周次', 60, true)
  const teacher = field(body.teacher, '教师名称', 60)
  const room = field(body.room, '教室', 80)
  const signature = JSON.stringify([name.normalize('NFKC').toLowerCase(), day, start, end, weeks])
  return { name, day, start, end, weeks, room, teacher, signature }
}

async function addCourse(owner, fields) {
  const item = { id: randomUUID(), ...owner, ...fields }
  try {
    return await store.insert('courses', item)
  } catch (error) {
    if (error.code === 11000) return null
    throw error
  }
}

api.get('/courses', async (req, res) => {
  const list = await store.find('courses', siteContent(req))
  list.sort((left, right) => left.day - right.day || left.start - right.start)
  res.json(list.map(publicRecord))
})

api.post('/courses', async (req, res) => {
  const item = await addCourse(own(req), courseFields(req.body))
  if (!item) throw responseError(409, '这门课已经添加过了。')
  res.status(201).json(publicRecord(item))
})

api.post('/courses/import', async (req, res) => {
  const input = req.body?.courses
  if (!Array.isArray(input) || !input.length || input.length > 200) {
    throw responseError(400, '每次可导入 1–200 条课程。')
  }
  const fields = input.map((item, index) => {
    try {
      if (!item || typeof item !== 'object') throw responseError(400, '课表格式不正确。')
      return courseFields(item)
    } catch (error) {
      throw responseError(400, `第 ${index + 1} 条课程：${error.message}`)
    }
  })
  let added = 0
  for (const item of fields) if (await addCourse(own(req), item)) added += 1
  res.json({ added, skipped: fields.length - added })
})

api.delete('/courses/:id', async (req, res) => {
  const item = await store.remove('courses', { id: req.params.id, ...own(req) })
  if (!item) throw responseError(404, '找不到这门课程。')
  res.json({ ok: true })
})

api.get('/tasks', async (req, res) => {
  const list = await store.find('tasks', siteContent(req))
  list.sort((left, right) => Number(left.done) - Number(right.done) || left.due.localeCompare(right.due))
  res.json(list.map(publicRecord))
})

api.post('/tasks', async (req, res) => {
  const title = field(req.body?.title, '任务标题', 120, true)
  const due = date(req.body?.due, '截止日期')
  const courseId = field(req.body?.courseId, '课程', 80)
  if (courseId && !await store.findOne('courses', { id: courseId, ...own(req) })) {
    throw responseError(400, '关联的课程不存在。')
  }
  const item = await store.insert('tasks', { id: randomUUID(), ...own(req), title, due, courseId, done: false })
  res.status(201).json(publicRecord(item))
})

api.patch('/tasks/:id', async (req, res) => {
  if (typeof req.body?.done !== 'boolean') throw responseError(400, '请选择任务是否已完成。')
  const item = await store.update('tasks', { id: req.params.id, ...own(req) }, { done: req.body.done })
  if (!item) throw responseError(404, '找不到这条任务。')
  res.json(publicRecord(item))
})

api.delete('/tasks/:id', async (req, res) => {
  if (!await store.remove('tasks', { id: req.params.id, ...own(req) })) throw responseError(404, '找不到这条任务。')
  res.json({ ok: true })
})

api.get('/entries', async (req, res) => {
  const scope = req.query.scope
  if (scope === 'admin' && req.user.role !== 'admin') {
    throw responseError(403, '只有站长可以查看这部分手账。')
  }
  const filter = scope === 'shared'
    ? { visibility: 'shared' }
    : scope === 'admin' ? { visibility: 'admin' } : own(req)
  const list = await store.find('entries', filter)
  list.sort((left, right) => right.date.localeCompare(left.date) || right.createdAt - left.createdAt)
  res.json(list.map(item => publicEntry(item, req.user)))
})

api.post('/entries', uploadImages, async (req, res) => {
  if (req.user.role !== 'admin') throw responseError(403, '手账由站长发布。')
  const text = field(req.body?.text, '手账内容', 1500)
  const entryDate = date(req.body?.date, '记录日期')
  const tag = field(req.body?.tag, '手账标签', 30)
  const visibility = ['shared', 'admin'].includes(req.body?.visibility) ? req.body.visibility : 'private'
  if (!text && !req.files?.length) throw responseError(400, '请写点内容或上传照片。')
  const images = await files.save(req.files || [], { ...own(req), shared: visibility === 'shared', adminOnly: visibility === 'admin' })
  let item
  try {
    item = await store.insert('entries', {
      id: randomUUID(), ...own(req), author: req.user.username,
      text, date: entryDate, tag, visibility, images, createdAt: new Date(),
    })
  } catch (error) {
    await Promise.allSettled(images.map(image => files.remove(image.id)))
    throw error
  }
  res.status(201).json(publicEntry(item, req.user))
})

api.delete('/entries/:id', async (req, res) => {
  const id = req.params.id
  let item = await store.remove('entries', { id, ...own(req) })
  if (!item && req.user.role === 'admin') {
    item = await store.remove('entries', { id, visibility: 'shared' })
      || await store.remove('entries', { id, visibility: 'admin' })
  }
  if (!item) throw responseError(404, '找不到这条手账。')
  await Promise.all(item.images.map(file => files.remove(file.id)))
  res.json({ ok: true })
})

function link(value) {
  const raw = field(value, '资料链接', 2048)
  if (!raw) return ''
  let url
  try { url = new URL(raw) } catch { throw responseError(400, '请输入完整的 HTTP 或 HTTPS 链接。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw responseError(400, '请输入完整的 HTTP 或 HTTPS 链接。')
  }
  return url.href
}

api.get('/resources', async (req, res) => {
  const list = await store.find('resources', siteContent(req))
  list.sort((left, right) => right.createdAt - left.createdAt)
  res.json(list.map(publicResource))
})

api.post('/resources', uploadResource, async (req, res) => {
  const title = field(req.body?.title, '资料标题', 100, true)
  const course = field(req.body?.course, '分类', 60)
  const url = link(req.body?.url)
  const attachment = req.files?.file?.[0]
  const embedded = req.files?.assets || []
  if (!attachment && embedded.length) throw responseError(400, '请先选择 Markdown 主文件。')
  if (!url && !attachment) throw responseError(400, '请填写资料链接或添加附件。')
  const attachments = attachment ? await files.save([attachment, ...embedded], { ...own(req), shared: true, download: true }) : []
  const [file, ...assets] = attachments
  let item
  try {
    item = await store.insert('resources', {
      id: randomUUID(), ...own(req), title, course, url, file: file || null, assets, createdAt: new Date(),
    })
  } catch (error) {
    await Promise.allSettled(attachments.map(attachment => files.remove(attachment.id)))
    throw error
  }
  res.status(201).json(publicResource(item))
})

api.delete('/resources/:id', async (req, res) => {
  const item = await store.remove('resources', { id: req.params.id, ...own(req) })
  if (!item) throw responseError(404, '找不到这份资料。')
  await Promise.all([item.file, ...(item.assets || [])].filter(Boolean).map(file => files.remove(file.id)))
  res.json({ ok: true })
})

api.get('/files/:id', files.send)
api.use((req, res) => res.status(404).json({ error: '找不到这个接口。' }))
api.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE' ? '文件大小超出限制。' : '附件数量或提交格式有误。'
    return res.status(400).json({ error: message })
  }
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: '提交格式不正确。' })
  if (error.type === 'entity.too.large') return res.status(413).json({ error: '提交的数据太大。' })
  if (error.status >= 400 && error.status <= 599) return res.status(error.status).json({ error: error.message })
  console.error('API error:', error.name, error.code || '')
  return res.status(500).json({ error: '服务器暂时未能完成操作，请稍后重试。' })
})

async function seedDemo(user) {
  const today = dateFormatter.format(new Date())
  const day = new Date(`${today}T12:00:00Z`).getUTCDay() || 7
  const owner = { ownerId: user.id }
  const firstCourse = await addCourse(owner, courseFields({
    name: 'Web 开发技术', day, start: 1, end: 2, weeks: '1-25', room: '教学楼 203', teacher: '陈老师',
  }))
  await addCourse(owner, courseFields({
    name: '数据结构', day: day % 7 + 1, start: 3, end: 4, weeks: '1-25', room: '实验楼 405', teacher: '林老师',
  }))
  await store.insert('tasks', {
    id: randomUUID(), ...owner, title: '整理 Web 大作业设计思路', due: today, courseId: firstCourse.id, done: false,
  })
  await store.insert('entries', {
    id: randomUUID(), ...owner, author: user.username, text: '下午在图书馆把网页草图画完了。回宿舍时路过操场，晚霞很好看。',
    date: today, tag: '校园日常', visibility: 'private', images: [], createdAt: new Date(),
  })
}

const dist = resolve('dist')
if (existsSync(resolve(dist, 'index.html'))) {
  app.use(express.static(dist))
  app.get('/{*path}', (req, res, next) => {
    if (extname(req.path) || !req.accepts('html')) return next()
    res.sendFile(resolve(dist, 'index.html'))
  })
}

const port = Number(process.env.PORT || 3001)
const host = '127.0.0.1'
app.listen(port, host, error => {
  if (error) {
    const reason = error.code === 'EADDRINUSE' ? '端口已被占用，请检查是否已有我爱上课后端在运行。' : error.message
    console.error(`我爱上课无法监听 ${host}:${port}。${reason}`)
    process.exit(1)
  }
  console.log(`我爱上课运行在 http://${host}:${port}（${store.mode === 'demo' ? '演示模式' : 'MongoDB 模式'}）`)
})
