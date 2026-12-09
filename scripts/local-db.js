import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const isWindows = process.platform === 'win32'
const windowsMongo = 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe'
const configuredMongo = process.env.MONGOD_PATH?.trim()
const mongod = configuredMongo || (isWindows && existsSync(windowsMongo) ? windowsMongo : 'mongod')
const port = process.env.MONGODB_LOCAL_PORT || '27018'
const dataDirectory = fileURLToPath(new URL('../.local-data/mongodb/', import.meta.url))

if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  console.error('MONGODB_LOCAL_PORT 必须是 1 到 65535 之间的整数。')
  process.exit(1)
}

if (configuredMongo && !existsSync(configuredMongo)) {
  console.error(`找不到 MONGOD_PATH 指定的程序：${configuredMongo}`)
  process.exit(1)
}

await mkdir(dataDirectory, { recursive: true })
console.log(`启动本地 MongoDB：mongodb://127.0.0.1:${port}`)
console.log(`数据目录：${dataDirectory}（按 Ctrl+C 停止）`)
const child = spawn(mongod, ['--bind_ip', '127.0.0.1', '--port', port, '--dbpath', dataDirectory], { stdio: 'inherit' })

let stopping = false
function stop(signal) {
  if (stopping) return
  stopping = true
  // 在 Windows 控制台，前台的 mongod 也会收到 Ctrl+C，可先自行保存数据并退出。
  if (!isWindows || signal !== 'SIGINT') child.kill(signal)
  setTimeout(() => child.kill(), 8000).unref()
}

process.on('SIGINT', () => stop('SIGINT'))
process.on('SIGTERM', () => stop('SIGTERM'))
child.once('error', error => {
  const message = error.code === 'ENOENT' ? '找不到 mongod。请先安装 MongoDB Community Server，或设置 MONGOD_PATH。' : error.message
  console.error(message)
  process.exitCode = 1
})
child.once('exit', code => {
  process.exitCode = stopping ? 0 : (code ?? 1)
})
