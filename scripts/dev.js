import { spawn } from 'node:child_process'

const children = [
  spawn(process.execPath, ['--env-file-if-exists=.env', '--watch', 'server/index.js'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]

function stop(exitCode = 0) {
  for (const child of children) child.kill()
  process.exitCode = exitCode
}

process.once('SIGINT', () => stop())
process.once('SIGTERM', () => stop())
for (const child of children) {
  child.once('exit', code => { if (code) stop(code) })
}
