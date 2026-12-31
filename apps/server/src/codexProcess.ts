import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

type Control = 'SIGSTOP' | 'SIGCONT' | 'SIGKILL'

function signalProcess(pid: number, signal: Control) {
  try { process.kill(pid, signal) }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
  }
}

// Codex tools may start their own process groups. On Linux include children
// forked by worker threads as well as the detached CLI's process group.
function signalTree(pid: number, signal: Control) {
  if (signal !== 'SIGCONT') signalProcess(-pid, 'SIGSTOP')
  if (process.platform === 'linux') {
    const pending = new Set([pid])
    for (const parent of pending) {
      const tasks = '/proc/' + parent + '/task'
      let threads: string[]
      try { threads = readdirSync(tasks) } catch { continue }
      for (const tid of threads) {
        let children: string
        try { children = readFileSync(tasks + '/' + tid + '/children', 'utf8') } catch { continue }
        for (const id of children.split(' ')) {
          const child = Number(id)
          if (!child || pending.has(child)) continue
          pending.add(child)
          if (signal !== 'SIGCONT') signalProcess(child, 'SIGSTOP')
        }
      }
    }
    for (const child of Array.from(pending).reverse()) {
      if (child !== pid) signalProcess(child, signal)
    }
  }
  signalProcess(-pid, signal)
}

function parseEvent(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line)
    if (isObject(value) && typeof value.type === 'string') return value
  } catch { /* Ignore non-JSON diagnostics and partial final lines. */ }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const rateLimited = /(?<![.\d])\b429\b|too many requests/i

export class CodexProcess {
  private pid?: number

  control(signal: Control) {
    if (this.pid) signalTree(this.pid, signal)
  }

  async run(cwd: string, env: NodeJS.ProcessEnv, prompt: string, thread: string | undefined,
    onEvent: (event: Record<string, unknown>) => void) {
    const flags = ['--json', '--dangerously-bypass-approvals-and-sandbox', '--']
    const args = thread ? ['exec', 'resume', ...flags, thread, '-'] : ['exec', ...flags, '-']
    const child = spawn('codex', args, { cwd, env, detached: true, stdio: 'pipe', shell: false })
    this.pid = child.pid
    const lines = createInterface({ input: child.stdout })
    let diagnostics = ''
    let failure = ''
    let completed = false

    const limit = () => {
      if (failure === 'Rate limited (429)') return
      failure = 'Rate limited (429)'
      this.control('SIGKILL')
    }
    lines.on('line', (line: string) => {
      const event = parseEvent(line)
      if (!event) return
      if (event.type === 'turn.completed') completed = true
      if (event.type === 'item.completed' && isObject(event.item) && event.item.type === 'error' &&
          typeof event.item.message === 'string' && rateLimited.test(event.item.message)) return limit()
      if (event.type === 'error' || event.type === 'turn.failed') {
        const message = isObject(event.error) ? event.error.message : event.message
        if (typeof message === 'string' && rateLimited.test(message)) return limit()
        if (event.type === 'turn.failed') failure = 'Codex turn failed'
        if (typeof message === 'string') diagnostics = (diagnostics + '\n' + message).slice(-4096)
      }
      onEvent(event)
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      const combined = diagnostics + text
      if (rateLimited.test(combined)) limit()
      diagnostics = combined.slice(-4096)
    })
    // A failed spawn or early exit can close the pipe before the write completes.
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    return new Promise<string | undefined>(resolve => {
      child.on('error', () => { failure = 'Unable to start Codex' })
      child.on('close', (code, signal) => {
        this.pid = undefined
        if (!failure && code !== 0) failure = 'Codex exited ' + (signal ?? code)
        if (!failure && !completed) failure = 'Missing turn.completed'
        resolve(failure ? [failure, diagnostics.trim()].filter(Boolean).join('\n') : undefined)
      })
    })
  }
}
