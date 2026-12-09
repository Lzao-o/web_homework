import { randomUUID } from 'node:crypto'
import { mkdir, open, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import multer from 'multer'
import { responseError } from './auth.js'

const uploadDir = path.resolve(process.env.UPLOAD_DIR || 'server/uploads')
const MB = 1024 * 1024
const markdownExtensions = ['.md', '.markdown']
const imageExtensions = ['.jpg', '.jpeg', '.png', '.webp']
const videoExtensions = ['.mp4', '.webm']
const resourceBytes = Symbol('resourceBytes')
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * MB, files: 3, fields: 8, fieldSize: 32 * 1024, parts: 12 },
})

export const uploadImages = upload.array('images', 3)
export const uploadAiImage = upload.single('image')
export const uploadResource = multer({
  storage: {
    _handleFile(req, file, done) {
      const extension = path.extname(file.originalname).toLowerCase()
      const limit = markdownExtensions.includes(extension) ? 1 : videoExtensions.includes(extension) ? 30 : 5
      let size = 0
      let failure
      const chunks = []
      file.stream.on('data', chunk => {
        if (failure) return
        size += chunk.length
        req[resourceBytes] = (req[resourceBytes] || 0) + chunk.length
        if (size > limit * MB) failure = responseError(400, `单个文件不能超过 ${limit} MB。`)
        if (req[resourceBytes] > 40 * MB) failure = responseError(413, '单份资料的文件总大小不能超过 40 MB。')
        if (failure) chunks.length = 0
        else chunks.push(chunk)
      })
      file.stream.on('end', () => {
        if (failure) done(failure)
        else done(null, { buffer: Buffer.concat(chunks, size), size })
      })
    },
    _removeFile(req, file, done) {
      delete file.buffer
      done(null)
    },
  },
  limits: { fileSize: 30 * MB, files: 9, fields: 4, fieldSize: 4096, parts: 13 },
}).fields([{ name: 'file', maxCount: 1 }, { name: 'assets', maxCount: 8 }])

function isHeader(buffer, bytes) {
  return buffer.subarray(0, bytes.length).equals(Buffer.from(bytes))
}

export function imageType(buffer) {
  if (isHeader(buffer, [255, 216, 255])) return 'image/jpeg'
  if (isHeader(buffer, [137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  throw responseError(400, '请上传 JPG、PNG 或 WebP 图片。')
}

function filename(original) {
  const name = original.split(/[\\/]/u).pop().replace(/[\u0000-\u001f\u007f]/gu, '')
  const decoded = /^[\u0000-\u00ff]+$/u.test(name) ? Buffer.from(name, 'latin1').toString('utf8') : name
  return (decoded.includes('\ufffd') ? name : decoded).slice(0, 180) || '附件'
}

function resourceInfo(file, name) {
  const extension = path.extname(name).toLowerCase()
  const buffer = file.buffer
  if (imageExtensions.includes(extension)) return { kind: 'image', type: imageType(buffer) }
  if (markdownExtensions.includes(extension)) {
    try {
      if (buffer.includes(0)) throw new Error()
      new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    } catch {
      throw responseError(400, 'Markdown 文件必须使用 UTF-8 文本编码。')
    }
    return { kind: 'markdown', type: 'text/plain; charset=utf-8' }
  }
  if (extension === '.mp4') {
    const boxSize = buffer.length > 16 ? buffer.readUInt32BE(0) : 0
    if (boxSize >= 16 && boxSize <= buffer.length && boxSize % 4 === 0 && buffer.toString('ascii', 4, 8) === 'ftyp') {
      return { kind: 'video', type: 'video/mp4' }
    }
  }
  if (extension === '.webm' && isHeader(buffer, [26, 69, 223, 163]) && buffer.subarray(4, 4096).includes(Buffer.from([66, 130, 132, 119, 101, 98, 109]))) {
    return { kind: 'video', type: 'video/webm' }
  }
  if (extension === '.pdf' && buffer.toString('ascii', 0, 5) === '%PDF-') return { kind: 'download', type: 'application/pdf' }
  if (extension === '.txt' && buffer.length && !buffer.includes(0)) return { kind: 'download', type: 'text/plain' }
  if (['.docx', '.pptx', '.xlsx'].includes(extension) && isHeader(buffer, [80, 75, 3, 4])) return { kind: 'download', type: 'application/octet-stream' }
  if (['.doc', '.ppt', '.xls'].includes(extension) && isHeader(buffer, [208, 207, 17, 224, 161, 177, 26, 225])) return { kind: 'download', type: 'application/octet-stream' }
  throw responseError(400, '请上传有效的 Markdown、图片、MP4、WebM、PDF、TXT 或 Office 文档。')
}

function resourceKind(file) {
  if (file.kind) return file.kind
  // Older resource images were stored as downloads after checking their signatures.
  if (file.download && imageExtensions.includes(path.extname(file.name).toLowerCase())) return 'image'
  return 'download'
}

function sendVideoBuffer(req, res, buffer) {
  const ranges = req.range(buffer.length, { combine: true })
  res.set('Accept-Ranges', 'bytes')
  if (ranges === -1) return res.status(416).set('Content-Range', `bytes */${buffer.length}`).end()
  if (ranges?.type !== 'bytes' || ranges.length !== 1) return res.send(buffer)
  const { start, end } = ranges[0]
  return res.status(206).set('Content-Range', `bytes ${start}-${end}/${buffer.length}`).send(buffer.subarray(start, end + 1))
}

async function readImageHeader(filePath) {
  const handle = await open(filePath, 'r')
  try {
    const bytes = Buffer.alloc(12)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return bytes.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export function createFiles(store) {
  const buffers = new Map()
  const filePath = id => path.join(uploadDir, id)
  const publicFile = ({ id, name, download }) => ({ url: `/api/files/${id}${download ? '?download=1' : ''}`, name })
  const publicResourceFile = file => {
    const kind = resourceKind(file)
    const result = { ...publicFile(file), kind }
    if (kind !== 'download') result.previewUrl = `/api/files/${file.id}?preview=1`
    return result
  }

  async function remove(id) {
    const metadata = await store.remove('files', { id })
    if (!metadata) return
    if (store.mode === 'demo') buffers.delete(id)
    else await unlink(filePath(id)).catch(error => { if (error.code !== 'ENOENT') throw error })
  }

  async function save(files, { ownerId, shared = false, download = false }) {
    const metadata = files.map(file => {
      const name = filename(file.originalname)
      const info = download ? resourceInfo(file, name) : { type: imageType(file.buffer) }
      return { id: randomUUID(), ownerId, shared, download, name, ...info }
    })
    if (download && metadata.length > 1) {
      const [main, ...assets] = metadata
      if (main.kind !== 'markdown') throw responseError(400, '只有 Markdown 资料可以附加图片或视频。')
      if (assets.some(file => !['image', 'video'].includes(file.kind))) {
        throw responseError(400, 'Markdown 的附属文件只支持图片和视频。')
      }
      const names = new Set(assets.map(file => file.name.normalize('NFC').toLowerCase()))
      if (names.size !== assets.length) throw responseError(400, '附属文件名不能重复。')
    }
    const saved = []
    try {
      if (metadata.length && store.mode === 'mongodb') await mkdir(uploadDir, { recursive: true })
      for (const [index, item] of metadata.entries()) {
        await store.insert('files', item)
        saved.push(item.id)
        if (store.mode === 'demo') buffers.set(item.id, files[index].buffer)
        else await writeFile(filePath(item.id), files[index].buffer, { flag: 'wx' })
      }
      return metadata
    } catch (error) {
      await Promise.allSettled(saved.map(remove))
      throw error
    }
  }

  async function send(req, res) {
    const metadata = await store.findOne('files', { id: req.params.id })
    if (!metadata || (!metadata.shared && metadata.ownerId !== req.user.id)) {
      throw responseError(404, '找不到这个文件。')
    }
    res.set('Cache-Control', 'private, no-store')
    res.set('X-Content-Type-Options', 'nosniff')
    const kind = resourceKind(metadata)
    const wantsPreview = req.query.preview === '1' && kind !== 'download'
    const buffer = store.mode === 'demo' ? buffers.get(metadata.id) : null
    if (store.mode === 'demo' && !buffer) throw responseError(404, '找不到这个文件。')
    let type = metadata.type
    if (req.query.download === '1' || (metadata.download && !wantsPreview)) res.attachment(metadata.name)
    else if (wantsPreview && kind === 'image' && type === 'application/octet-stream') {
      try {
        type = imageType(buffer || await readImageHeader(filePath(metadata.id)))
      } catch {
        throw responseError(404, '找不到可预览的图片。')
      }
    }
    res.type(type)
    if (buffer) return kind === 'video' ? sendVideoBuffer(req, res, buffer) : res.send(buffer)
    await new Promise((resolve, reject) => {
      res.sendFile(filePath(metadata.id), { cacheControl: false, lastModified: false }, error => {
        if (error) reject(error.status === 404 ? responseError(404, '找不到这个文件。') : error)
        else resolve()
      })
    })
  }

  return { save, remove, send, publicFile, publicResourceFile }
}
