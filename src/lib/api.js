export async function api(path, { method = 'GET', body } = {}) {
  const multipart = body instanceof FormData
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body && !multipart ? { 'Content-Type': 'application/json' } : undefined,
    body: body && !multipart ? JSON.stringify(body) : body,
  })
  const isJson = response.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await response.json() : null
  if (!response.ok || !data) {
    const error = new Error(data?.error || (response.status >= 500 ? '后端暂时无法连接，请稍后再试。' : '请求未完成，请重试。'))
    error.status = response.status
    throw error
  }
  return data
}
