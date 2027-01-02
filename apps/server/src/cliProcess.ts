import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { CliProvider, ToolCallRecord } from '@relaydock/protocol'

// Each driver translates its own wire format. Only the adapter emits protocol events.
export interface CliUpdate {
  session?: string
  model?: unknown
  log?: string
  reply?: { id: string; text: string }
  tool?: Pick<ToolCallRecord, 'id' | 'name' | 'status' | 'durationMs'> & { input?: string; output?: string }
  usage?: { input: unknown; output: unknown }
  completed?: boolean
  failure?: string
  diagnostic?: string
}

export interface CliDriver {
  provider: CliProvider
  name: string
  command: string
  turn(prompt: string, session?: string, model?: string, readOnly?: boolean): {
    args: string[]
    env?: NodeJS.ProcessEnv
    stdin?: string
    read(event: Record<string, unknown>): CliUpdate | CliUpdate[] | undefined
  }
}

type Control = 'SIGSTOP' | 'SIGCONT' | 'SIGKILL'

function signalProcess(pid: number, signal: Control) {
  try { process.kill(pid, signal) }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
  }
}

// CLI tools may start their own process groups. On Linux include children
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
    if (isObject(value)) return value
  } catch { /* Ignore non-JSON diagnostics and partial final lines. */ }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function preview(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value == null) return
  try { return JSON.stringify(value) } catch { return }
}

// Extract the error message only. Some providers include request headers in error objects.
export function diagnostic(error: unknown): string | undefined {
  if (typeof error === 'string') return error
  if (!isObject(error)) return
  for (const code of [error.statusCode, error.code, error.status]) {
    if (code === 429 || code === '429') return 'HTTP 429'
    if (code === 503 || code === '503' || code === 'overloaded_error') return 'Upstream overloaded'
  }
  return typeof error.message === 'string' ? error.message : undefined
}

function upstreamFailure(text: string) {
  if (/(?<![.\d])\b429\b|too many requests/i.test(text)) return 'Rate limited (429)'
  if (/overloaded|over capacity|HTTP(?: \S+)? 503|503 Service Unavailable/i.test(text)) return 'Upstream overloaded'
}

export class CliProcess {
  constructor(private driver: CliDriver) {}

  private pid?: number

  control(signal: Control) {
    if (this.pid) signalTree(this.pid, signal)
  }

  async run(cwd: string, env: NodeJS.ProcessEnv, prompt: string, session: string | undefined,
    onUpdate: (update: CliUpdate) => void, model?: string, readOnly = false) {
    const { command, name, turn } = this.driver
    const { args, stdin, read, env: overrides } = turn(prompt, session, model, readOnly)
    const child = spawn(command, args, { cwd, env: { ...env, ...overrides }, detached: true, stdio: 'pipe', shell: false })
    this.pid = child.pid
    const lines = createInterface({ input: child.stdout })
    let diagnostics = ''
    let failure = ''
    let completed = false

    const stopOnLimit = (text: string) => {
      const reason = upstreamFailure(text)
      if (!reason) return false
      if (failure !== reason) this.control('SIGKILL')
      failure = reason
      return true
    }
    const receive = (update: CliUpdate) => {
      if (update.diagnostic) {
        if (stopOnLimit(update.diagnostic)) {
          // A failed final result can still report usage from earlier requests.
          if (update.usage && !completed) onUpdate(update)
          return
        }
        diagnostics = (diagnostics + '\n' + update.diagnostic).slice(-4096)
      }
      if (update.failure) failure = update.failure
      // Some CLIs repeat the final result. Its usage is already included.
      if (completed && update.completed) return
      if (update.completed !== undefined) completed = update.completed
      onUpdate(update)
    }
    lines.on('line', (line: string) => {
      const event = parseEvent(line)
      if (!event || failure) return
      const updates = read(event)
      if (!updates) return
      if (!Array.isArray(updates)) return receive(updates)
      for (const update of updates) {
        if (failure) break
        receive(update)
      }
    })
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      const combined = diagnostics + text
      if (stopOnLimit(combined)) return
      diagnostics = combined.slice(-4096)
    })
    // A failed spawn or early exit can close the pipe before the write completes.
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    return new Promise<string | undefined>(resolve => {
      child.on('error', () => { failure = 'Unable to start ' + name })
      child.on('close', (code, signal) => {
        this.pid = undefined
        if (!failure && code !== 0) failure = name + ' exited ' + (signal ?? code)
        if (!failure && !completed) failure = name + ' did not report completion'
        resolve(failure ? [failure, diagnostics.trim()].filter(Boolean).join('\n') : undefined)
      })
    })
  }
}
