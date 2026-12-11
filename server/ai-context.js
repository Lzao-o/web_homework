import { weekIncludes, weekdays } from '../src/lib/calendar.js'

const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' })
const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
})
const dayMs = 24 * 60 * 60 * 1000

function todayKey() {
  return dateFormatter.format(new Date())
}

function weekdayOf(date) {
  return weekdays[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]
}

function daysUntil(due, today) {
  const target = Date.parse(`${due}T00:00:00Z`)
  const base = Date.parse(`${today}T00:00:00Z`)
  if (!Number.isFinite(target) || !Number.isFinite(base)) return null
  return Math.round((target - base) / dayMs)
}

function deadlineLabel(days) {
  if (days === null) return '截止日期未知'
  if (days < 0) return `已逾期 ${-days} 天`
  if (days === 0) return '今天截止'
  if (days === 1) return '明天截止'
  return `${days} 天后截止`
}

function oneLine(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function timeValue(value) {
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : 0
}

function timeOf(value) {
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? '' : timeFormatter.format(time)
}

function entryDayLabel(entry, today) {
  const days = daysUntil(entry.date, today)
  if (days === null) return '日期未知'
  if (days === 0) return '今天'
  if (days === -1) return '昨天'
  if (days < 0) return `${-days} 天前`
  return `${days} 天后`
}

function entryLine(entry, today) {
  const meta = [
    entryDayLabel(entry, today),
    timeOf(entry.createdAt),
    entry.tag ? `标签：${oneLine(entry.tag, 20)}` : '',
    entry.visibility === 'shared' ? '站内分享' : '仅自己可见',
  ].filter(Boolean).join(' · ')
  const text = entry.text
    ? oneLine(entry.text, 300)
    : `（只有 ${entry.images?.length || 0} 张照片，没有文字；你看不到照片内容）`
  return `- ${meta}：${text}`
}

function extensionOf(name) {
  return String(name ?? '').toLowerCase().match(/\.([^.]+)$/u)?.[1] || ''
}

function resourceFileKind(file) {
  if (!file) return ''
  if (file.kind) return file.kind
  const extension = extensionOf(file.name)
  if (['jpg', 'jpeg', 'png', 'webp'].includes(extension)) return 'image'
  if (['mp4', 'webm'].includes(extension)) return 'video'
  if (['md', 'markdown'].includes(extension)) return 'markdown'
  return 'download'
}

const documentNames = {
  pdf: 'PDF 文档',
  doc: 'Word 文档',
  docx: 'Word 文档',
  ppt: 'PPT 演示',
  pptx: 'PPT 演示',
  xls: 'Excel 表格',
  xlsx: 'Excel 表格',
  txt: 'TXT 文本',
}

function resourceType(resource) {
  if (!resource.file) return '链接'
  const kind = resourceFileKind(resource.file)
  if (kind === 'markdown') return 'Markdown 笔记'
  if (kind === 'image') return '图片'
  if (kind === 'video') return '视频'
  return documentNames[extensionOf(resource.file.name)] || '附件'
}

function mediaSummary(resource) {
  const assets = resource.assets || []
  if (!assets.length) return ''
  const images = assets.filter(asset => resourceFileKind(asset) === 'image').length
  const videos = assets.filter(asset => resourceFileKind(asset) === 'video').length
  const parts = []
  if (images) parts.push(`${images} 张图`)
  if (videos) parts.push(`${videos} 段视频`)
  return parts.join('、')
}

function hostOf(value) {
  try {
    return new URL(value).hostname.replace(/^www\./u, '')
  } catch {
    return ''
  }
}

function resourceLine(resource) {
  const type = resourceType(resource)
  const details = []
  if (resource.course) details.push(`分类：${oneLine(resource.course, 24)}`)
  if (resource.file) {
    const kind = resourceFileKind(resource.file)
    if (kind === 'markdown') {
      const media = mediaSummary(resource)
      details.push(media ? `可在线阅读，附 ${media}` : '可在线阅读')
    } else if (kind === 'image') {
      details.push('可放大查看')
    } else if (kind === 'video') {
      details.push('可在线播放')
    } else {
      details.push('下载后查看')
    }
  }
  if (resource.url) {
    const host = hostOf(resource.url)
    details.push(resource.file ? `另有链接${host ? `（${host}）` : ''}` : `外部链接${host ? `（${host}）` : ''}`)
  }
  if (resource.createdAt) details.push(`添加：${dateFormatter.format(new Date(resource.createdAt))}`)
  return `- [${type}] 《${oneLine(resource.title, 60)}》｜${details.join('；')}`
}


// 读取排期所需数据，以及用户本人授权用于「关心」的手账和站内学习资料。
// 手账只取当前用户自己的记录，不读取他人手账，也不读取他人私密内容。
export async function buildAiContext(store, user, { week = null } = {}) {
  const [allCourses, tasks, entries, resources] = await Promise.all([
    store.find('courses', { ownerId: user.id }),
    store.find('tasks', { ownerId: user.id }),
    store.find('entries', { ownerId: user.id }),
    store.find('resources', {}),
  ])

  const courses = allCourses
    .filter(course => week === null || weekIncludes(course.weeks, week))
    .sort((left, right) => left.day - right.day || left.start - right.start)
    .slice(0, 40)
  const pendingTasks = tasks.filter(task => !task.done)
  const pending = pendingTasks
    .sort((left, right) => String(left.due).localeCompare(String(right.due)))
    .slice(0, 30)
  const completed = tasks.filter(task => task.done).length
  const courseNames = new Map(allCourses.map(course => [course.id, course.name]))

  const today = todayKey()
  const journalEntries = entries
    .filter(entry => entry.date)
    .sort((left, right) => String(right.date).localeCompare(String(left.date)) || timeValue(right.createdAt) - timeValue(left.createdAt))
  const todayEntries = journalEntries.filter(entry => entry.date === today)
  const journal = (todayEntries.length ? todayEntries : journalEntries).slice(0, todayEntries.length ? 3 : 2)

  const recentResources = resources
    .filter(resource => resource.title)
    .sort((left, right) => timeValue(right.createdAt) - timeValue(left.createdAt))
    .slice(0, 6)

  const lines = [
    `今天是 ${today}（${weekdayOf(today)}）${week ? `，当前是第 ${week} 周` : '，没有设置当前教学周'}。`,
    '',
    `【${todayEntries.length ? '今日手账' : '最近手账'}（仅当前用户本人所写，可能包含私密内容）】`,
  ]

  if (!journal.length) {
    lines.push('（还没有手账记录）')
  } else {
    if (!todayEntries.length) lines.push(`（今天还没有写手账，下面是最近的记录）`)
    for (const entry of journal) lines.push(entryLine(entry, today))
    if (todayEntries.length > journal.length) {
      lines.push(`（今天还有 ${todayEntries.length - journal.length} 条手账未展开）`)
    }
  }

  lines.push('', '【最近学习资料（站内共享，按添加时间排序；方括号里是实际文件类型）】')
  if (!recentResources.length) {
    lines.push('（资料库还没有内容）')
  } else {
    for (const resource of recentResources) lines.push(resourceLine(resource))
  }

  lines.push('', '【本周课表】')
  if (!courses.length) {
    lines.push(week ? '（本周没有课程记录）' : '（没有课程记录）')
  } else {
    for (const course of courses) {
      const span = course.start === course.end ? `第${course.start}节` : `第${course.start}–${course.end}节`
      const location = course.room ? ` @${oneLine(course.room, 30)}` : ''
      const teacher = course.teacher ? `（${oneLine(course.teacher, 20)}）` : ''
      lines.push(`- ${weekdays[course.day - 1]} ${span} ${oneLine(course.name, 40)}${location}${teacher}`)
    }
  }
  if (!week && allCourses.length) lines.push('（未按周筛选，课表可能包含非本周课程）')

  lines.push('', '【待办任务（按截止日期排序）】')
  if (!pending.length) {
    lines.push('（没有未完成的任务）')
  } else {
    for (const task of pending) {
      const due = task.due || '未知'
      const courseName = task.courseId && courseNames.get(task.courseId)
      const extra = courseName ? `，课程：${oneLine(courseName, 30)}` : ''
      lines.push(`- [${deadlineLabel(daysUntil(task.due, today))}] ${oneLine(task.title, 80)}（截止 ${due}${extra}）`)
    }
    if (pendingTasks.length > pending.length) {
      lines.push(`（共 ${pendingTasks.length} 项待办，这里只列出最紧急的 ${pending.length} 项）`)
    }
  }

  lines.push('', `【已完成】共 ${completed} 项任务已完成，未展开。`)
  return lines.join('\n')
}
