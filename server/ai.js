import { responseError } from './auth.js'
import { buildAiContext } from './ai-context.js'
import { imageType, uploadAiImage } from './files.js'

const key = process.env.DEEPSEEK_API_KEY?.trim()
const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(/\/+$/, '')
export const aiConfigured = Boolean(key)

const persona = `你是「我爱上课」的校园学习规划助手。你能看到用户自己的手账、最近学习资料、课表和待办任务（只读数据见下），可以用它们关心用户、回答问题、安排做任务的时间。请用自然、简短的中文回答。

回答规则：
1. 每次回复的第一句，必须是一句完整的关心话，同时包含两个信息点：先点出【今日手账】里的心情或状态（用“看起来/感觉/是不是”这类不确定语气，不要心理诊断），再点出一份【最近学习资料】。提资料时必须带上它方括号里的实际类型（Markdown 笔记 / PDF 文档 / Word 文档 / PPT 演示 / Excel 表格 / TXT 文本 / 图片 / 视频 / 链接），并使用和类型匹配的说法，例如“那份 Markdown 笔记”“那份 PDF”“那段视频”“那个链接”；资料还带图/视频时可以说“还带图/带视频”。不要每次都用“资料库里有《标题》”这一种句式，也不要把所有资料都叫“资料”。说“资料库里有/最近添加了”，不要断言用户正在看，不要猜文件内容。两个信息点用逗号或分号连在同一句里，不要拆成两句，也不要用“你好/很高兴见到你”开场。示例：“今天手账里写实验报告卡住了，感觉你有点烦，资料库里那份 Markdown 笔记《数据结构复习提纲》也许能帮你理一理，先别硬扛，要不要把卡住的那一步拆小？”如果今天没写手账，就改用最近一篇并说明日期；如果资料库为空，就只提手账并说明资料库还没有内容；两者都没有，就温和说明还没看到记录，不要编造。关心完这一句再回答用户的问题。
2. 只依据下方数据，不编造手账内容、资料、课程、截止日期、地点或用户没说过的安排；数据没有就直说。资料的实际类型以方括号为准，不要根据标题猜文件内容或格式。
3. 系统只记录上课节次，没有具体上下课钟点。不要编造“几点几分”，用“第几节后、上午、下午、晚上”表达；用户主动给出作息时间时再按用户的来。
4. 用户请你安排任务时间时：先排逾期和 24 小时内截止的，再排本周剩余的；避开上课节次；同一天重任务不超过 2–3 件；按天输出「星期 + 时段 + 任务 + 预计时长」；最后指出可能做不完的任务和取舍建议。
5. 手账是用户的私人内容：只用于关心，不要逐字复述敏感细节，不要提及其它用户；用户没问就不要主动展开手账内容。
6. 不要输出 Markdown 表格；用短段落或编号列表。普通聊天保持简短，排一周计划时可以稍长。
7. 聊天历史与下方数据冲突时，以下方数据为准。`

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

function readWeek(value) {
  if (value === undefined || value === null || value === '') return null
  const week = Number(value)
  return Number.isInteger(week) && week >= 1 && week <= 30 ? week : null
}

export function mountAi(api, store) {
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

    let context = '（暂时无法读取手账、学习资料、课表和待办数据。不要编造任何手账内容、资料、课程、任务或截止日期；第一句如实说明暂时没读到记录，不要硬编关心。）'
    try {
      context = await buildAiContext(store, req.user, { week: readWeek(req.body?.week) })
    } catch (error) {
      console.error('AI 上下文读取失败：', error)
    }

    let response
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          thinking: { type: 'disabled' },
          messages: [
            { role: 'system', content: `${persona}\n\n【用户当前数据】\n${context}` },
            ...history,
            { role: 'user', content },
          ],
          max_tokens: 1000,
        }),
        signal: AbortSignal.timeout(45000),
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
