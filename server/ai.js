import { responseError } from './auth.js'
import { imageType, uploadAiImage } from './files.js'

const key = process.env.DEEPSEEK_API_KEY?.trim()
const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
export const aiConfigured = Boolean(key)

function readHistory(value) {
  let parsed
  try {
    parsed = JSON.parse(value || '[]')
  } catch {
    throw responseError(400, '聊天记录格式不正确。')
  }
  if (!Array.isArray(parsed)) throw responseError(400, '聊天记录格式不正确。')
  return parsed.slice(-8).filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string')
    .map(({ role, content }) => ({ role, content: content.trim().slice(0, 2000) }))
    .filter(item => item.content)
}

export function mountAi(api) {
  api.post('/ai/chat', (req, res, next) => {
    if (!key) return next(responseError(503, '尚未配置 DeepSeek API，请联系站长。'))
    next()
  }, uploadAiImage, async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
    if (!message && !req.file) throw responseError(400, '请输入文字或选择一张图片。')
    if (message.length > 2000) throw responseError(400, '每条消息最多 2000 字。')
    const history = readHistory(req.body?.history)
    let content = message
    if (req.file) {
      const type = imageType(req.file.buffer)
      content = [
        { type: 'text', text: message || '请简要描述这张图片。' },
        { type: 'image_url', image_url: { url: `data:${type};base64,${req.file.buffer.toString('base64')}` } },
      ]
    }

    let response
    try {
      response = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          thinking: { type: 'disabled' },
          messages: [
            { role: 'system', content: '你是课伴的校园助手。用自然、简短的中文聊天，可以帮用户整理作业思路或拟写手账文案。只依据用户实际提供的内容，不编造个人记录。' },
            ...history,
            { role: 'user', content },
          ],
          max_tokens: 500,
        }),
        signal: AbortSignal.timeout(35000),
      })
    } catch {
      throw responseError(502, '暂时无法连接 DeepSeek，请稍后重试。')
    }

    if (!response.ok) {
      if (response.status === 429) throw responseError(429, 'DeepSeek 请求较多，请稍后重试。')
      if (response.status === 401 || response.status === 402) throw responseError(503, 'DeepSeek 密钥或余额需要检查。')
      throw responseError(502, 'DeepSeek 暂时未能处理这条消息，请重试。')
    }
    const data = await response.json().catch(() => null)
    const reply = data?.choices?.[0]?.message?.content
    if (typeof reply !== 'string' || !reply.trim()) throw responseError(502, '小人暂时没有回复，请重试。')
    res.json({ reply: reply.trim() })
  })
}
