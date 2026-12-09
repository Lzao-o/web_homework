import { validateCourse, weekdays } from './calendar.js'

const periodMarker = /\(\s*(\d{1,2})\s*(?:[-–—~至]\s*(\d{1,2}))?\s*节\s*\)/g
const creditMarker = /\/\s*学\s*分\s*:\s*\d+(?:\.\d+)?/

function textLines(items, [a, b, c, d, offsetX, offsetY]) {
  const positioned = items.filter((item) => item.str?.trim()).map((item) => ({
    text: item.str,
    // Use visual coordinates so landscape pages work even when stored rotated.
    x: a * item.transform[4] + c * item.transform[5] + offsetX,
    y: b * item.transform[4] + d * item.transform[5] + offsetY,
    width: item.width,
  }))
  positioned.sort((left, right) => left.y - right.y || left.x - right.x)

  const lines = []
  for (const item of positioned) {
    const last = lines.at(-1)
    if (last && Math.abs(last.y - item.y) <= 2) last.items.push(item)
    else lines.push({ y: item.y, items: [item] })
  }
  return lines.map(({ items }) => items.sort((left, right) => left.x - right.x))
}

function weekdayCenters(line) {
  const centers = weekdays.map((day) => {
    const item = line.find(({ text }) => text.replace(/\s/g, '') === day)
    return item ? item.x + item.width / 2 : null
  })
  return centers.every(Number.isFinite) ? centers : null
}

function columnBoundaries(centers, pageWidth) {
  const first = centers[0] - (centers[1] - centers[0]) / 2
  const middles = centers.slice(1).map((center, index) => (centers[index] + center) / 2)
  const last = centers[6] + (centers[6] - centers[5]) / 2
  return [first, ...middles, last].map((position) => position / pageWidth)
}

function collectWeekdays(pages) {
  const columns = weekdays.map(() => [])
  let boundaries = null
  let skippedUnscheduled = false

  for (const { items, viewport } of pages) {
    const lines = textLines(items, viewport.transform)
    const header = lines.findIndex((line) => weekdayCenters(line))
    if (header >= 0) boundaries = columnBoundaries(weekdayCenters(lines[header]), viewport.width)
    if (!boundaries) continue

    for (const line of lines.slice(header + 1)) {
      const text = line.map((item) => item.text).join('').replace(/\s/g, '').normalize('NFKC')
      if (text.startsWith('其他课程:')) {
        skippedUnscheduled = true
        break
      }
      if (text.includes('打印时间:')) break

      const cells = weekdays.map(() => '')
      for (const item of line) {
        const x = item.x / viewport.width
        const day = boundaries.findIndex((left, index) => x >= left && x < boundaries[index + 1])
        if (day >= 0) cells[day] += item.text
      }
      cells.forEach((value, day) => {
        if (value.trim()) columns[day].push(value)
      })
    }
  }

  if (!boundaries) throw new Error('没有识别到星期一至星期日的课表表头。请确认这是教务系统导出的个人周课表。')
  return { columns, skippedUnscheduled }
}

function readDay(lines, day, courses, errors) {
  const text = lines.join('\n').normalize('NFKC')
  const periods = [...text.matchAll(periodMarker)]
  let nextNameStart = 0

  periods.forEach((period, index) => {
    const name = text.slice(nextNameStart, period.index).replace(/[★☆□■]/g, '').replace(/\s*\n\s*/g, '').trim()
    const metadataStart = period.index + period[0].length
    const nextPeriod = periods[index + 1]?.index ?? text.length
    const nearbyMetadata = text.slice(metadataStart, nextPeriod)
    const credit = nearbyMetadata.match(creditMarker)
    const metadata = credit ? nearbyMetadata.slice(0, credit.index) : nearbyMetadata
    nextNameStart = credit ? metadataStart + credit.index + credit[0].length : nextPeriod

    const fields = metadata.replace(/\s*\n\s*/g, '')
    const result = validateCourse({
      name,
      day,
      start: Number(period[1]),
      end: Number(period[2] || period[1]),
      weeks: fields.split('/', 1)[0],
      room: fields.match(/\/\s*场地\s*:\s*([^/]*)/)?.[1] || '',
      teacher: fields.match(/\/\s*教师\s*:\s*([^/]*)/)?.[1] || '',
    })

    if (result.error) errors.push(`${weekdays[day - 1]}第 ${period[1]} 节：${result.error}`)
    else courses.push(result.course)
  })
}

export function parseSchedulePages(pages) {
  if (!pages.some(({ items }) => items.some((item) => item.str?.trim()))) {
    throw new Error('PDF 中没有可读取的文字。请使用教务系统导出的电子课表，或改用 CSV 导入。')
  }

  const { columns, skippedUnscheduled } = collectWeekdays(pages)
  const courses = []
  const errors = []
  columns.forEach((lines, index) => readDay(lines, index + 1, courses, errors))

  if (!courses.length && !errors.length) throw new Error('没有识别到包含上课节次的课程，请检查所选 PDF。')
  const warnings = skippedUnscheduled ? ['“其他课程”栏未标注星期和节次，已跳过。'] : []
  return { courses, errors, warnings }
}

export async function parseSchedulePdf(file) {
  const [pdfjs, worker, chineseEncoding, chineseUnicode] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    import('pdfjs-dist/cmaps/UniGB-UCS2-H.bcmap?url'),
    import('pdfjs-dist/cmaps/Adobe-GB1-UCS2.bcmap?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default

  // The school's PDF uses a Chinese font code map without embedding it.
  // Load the two PDF.js tables from this site's own assets.
  const cmapUrls = new Map([
    ['UniGB-UCS2-H.bcmap', chineseEncoding.default],
    ['Adobe-GB1-UCS2.bcmap', chineseUnicode.default],
  ])
  class PdfCharacterMaps {
    async fetch({ filename }) {
      const url = cmapUrls.get(filename)
      if (!url) throw new Error('课表 PDF 使用了暂未支持的字库。')
      const response = await fetch(url)
      if (!response.ok) throw new Error('读取 PDF 字库失败。')
      return new Uint8Array(await response.arrayBuffer())
    }
  }

  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    BinaryDataFactory: PdfCharacterMaps,
    useWorkerFetch: false,
    useWasm: false,
    isEvalSupported: false,
  })
  const pages = []
  try {
    const pdf = await task.promise
    if (pdf.numPages > 20) throw new Error('课表 PDF 最多支持 20 页。')
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index)
      const { items } = await page.getTextContent()
      pages.push({ viewport: page.getViewport({ scale: 1 }), items })
    }
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('请先解除 PDF 的密码保护，再重新导入。')
    if (error.name === 'InvalidPDFException') throw new Error('无法打开这个 PDF，请重新从教务系统导出课表。')
    throw error
  } finally {
    await task.destroy()
  }

  return parseSchedulePages(pages)
}
