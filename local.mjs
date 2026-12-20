import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const processes = []
let stopping = false

function shutdown(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of processes) {
    if (child.exitCode === null && !child.killed) child.kill()
  }
}

function start(args) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true })
  processes.push(child)
  child.on('error', error => {
    console.error(error.message)
    shutdown(1)
  })
  child.on('exit', code => shutdown(code ?? 1))
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
start([require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', process.env.PORT || '3000'])
start(['--env-file=.env', 'worker.mjs'])
