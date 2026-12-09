export const TERM_START_KEY = 'keban-term-start'
export const weekdays = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']

export function dateKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function weekday(date = new Date()) {
  return date.getDay() || 7
}

export function getCurrentWeek(start = localStorage.getItem(TERM_START_KEY)) {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return null

  const firstMonday = new Date(`${start}T00:00:00Z`)
  if (!Number.isFinite(firstMonday.getTime()) || firstMonday.getUTCDay() !== 1 || firstMonday.toISOString().slice(0, 10) !== start) return null

  const today = new Date(`${dateKey()}T00:00:00Z`)
  const week = Math.floor((today - firstMonday) / (7 * 24 * 60 * 60 * 1000)) + 1
  return week >= 1 && week <= 30 ? week : null
}

const weekRange = /^(\d{1,2})(?:-(\d{1,2}))?([单双])?$/

function weekParts(value) {
  return String(value ?? '')
    .replace(/\s|[第()（）]/g, '')
    .replace(/[，、；;]/g, ',')
    .replace(/[–—~～至]/g, '-')
    .replace(/周/g, '')
    .split(',')
}

function readWeekRange(part) {
  const match = part.match(weekRange)
  if (!match) return null

  const start = Number(match[1])
  const end = Number(match[2] || match[1])
  if (start < 1 || end > 30 || start > end) return null

  return { start, end, parity: match[3] || '' }
}

export function normalizeWeeks(value) {
  const ranges = weekParts(value).map(readWeekRange)
  if (ranges.some((range) => !range)) return ''

  return ranges.map(({ start, end, parity }) => `${start}${start === end ? '' : `-${end}`}${parity}`).join(',')
}

export function weekIncludes(value, week) {
  if (!Number.isInteger(week) || week < 1 || week > 30) return false

  return weekParts(value).some((part) => {
    const range = readWeekRange(part)
    if (!range || week < range.start || week > range.end) return false
    return !range.parity || (week % 2 ? range.parity === '单' : range.parity === '双')
  })
}

export const sampleCourseCsv = [
  '课程名称,星期,开始节次,结束节次,周次,教室,教师',
  'Web 开发技术,星期一,1,2,1-16,教学楼 302,示例教师',
  '大学英语,星期三,3,4,1-16单,教学楼 205,',
  '计算机网络,星期五,5,6,1-16,实验楼 208,',
].join('\r\n')

const columns = {
  name: ['课程名称', '课程名', '课程', 'name'],
  day: ['星期', '星期几', '周几', 'day'],
  start: ['开始节次', '起始节次', 'start'],
  end: ['结束节次', '终止节次', 'end'],
  weeks: ['周次', '上课周次', 'weeks'],
  room: ['教室', '上课地点', 'room'],
  teacher: ['教师', '任课教师', 'teacher'],
}

function parseDay(value) {
  const label = String(value ?? '').trim().replace(/^周/, '星期').replace(/天$/, '日')
  const namedDay = weekdays.indexOf(label) + 1
  return namedDay || Number(label)
}

export function validateCourse(input) {
  const course = {
    name: String(input.name ?? '').trim(),
    day: parseDay(input.day),
    start: Number(input.start),
    end: Number(input.end),
    weeks: normalizeWeeks(input.weeks),
    room: String(input.room ?? '').trim(),
    teacher: String(input.teacher ?? '').trim(),
  }

  if (!course.name || course.name.length > 80) return { error: '课程名称需为 1–80 字' }
  if (!Number.isInteger(course.day) || course.day < 1 || course.day > 7) return { error: '星期应为星期一至星期日，或 1–7' }
  if (![course.start, course.end].every(Number.isInteger) || course.start < 1 || course.end > 12 || course.start > course.end) return { error: '节次应在 1–12 之间，且结束节次不能早于开始节次' }
  if (!course.weeks || course.weeks.length > 60) return { error: '周次应在 1–30 之间，例如 1-16 或 1-16单,18' }
  if (course.room.length > 80 || course.teacher.length > 60) return { error: '教室最多 80 字，教师最多 60 字' }

  return { course }
}

function readTable(text, separator) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false

  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"'
        index++
      } else if (quoted || cell === '') {
        quoted = !quoted
      } else {
        cell += character
      }
    } else if (!quoted && (character === separator || character === '\n')) {
      row.push(cell.trim())
      cell = ''
      if (character === '\n') {
        rows.push(row)
        row = []
      }
    } else {
      cell += character
    }
  }

  if (quoted) throw new Error('发现未闭合的引号，请检查文件内容。')
  rows.push([...row, cell.trim()])
  return rows
}

export function parseCourseTable(text) {
  const sample = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!sample) throw new Error('先选择 CSV 文件或粘贴表格内容。')

  const firstLine = sample.split('\n', 1)[0]
  const [header, ...rows] = readTable(sample, firstLine.includes('\t') ? '\t' : ',')
  const indexByField = Object.fromEntries(Object.entries(columns).map(([field, names]) => [field, header.findIndex((label) => names.includes(label.toLowerCase()))]))
  const required = ['name', 'day', 'start', 'end', 'weeks']
  if (required.some((field) => indexByField[field] < 0)) throw new Error('表头需要课程名称、星期、开始节次、结束节次和周次，请参照模板。')

  const courses = []
  const errors = []
  rows.forEach((row, index) => {
    if (!row.some(Boolean)) return
    const values = Object.fromEntries(Object.entries(indexByField).map(([field, column]) => [field, row[column] ?? '']))
    const result = validateCourse(values)
    if (row.length > header.length) errors.push(`第 ${index + 2} 行：列数过多，带逗号的值需用双引号包住`)
    else if (result.error) errors.push(`第 ${index + 2} 行：${result.error}`)
    else courses.push(result.course)
  })

  if (!courses.length && !errors.length) throw new Error('文件只有表头，请至少填写一门课程。')
  if (courses.length > 100) throw new Error('一次最多导入 100 条课程。')
  return { courses, errors }
}
