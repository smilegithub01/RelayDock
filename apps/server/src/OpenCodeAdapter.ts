import { commands } from './config.js'
import { CliAdapter } from './CliAdapter.js'
import { diagnostic, isObject, preview } from './cliProcess.js'
import type { CliDriver, CliUpdate } from './cliProcess.js'

const openCode: CliDriver = {
  provider: 'opencode', name: 'OpenCode', command: commands.opencode,
  turn(prompt, session, model, readOnly) {
    const args = ['run', '--format', 'json', '--standalone']
    if (readOnly) args.push('--agent', 'plan')
    if (model) args.push('--model', model)
    if (session) args.push('--session', session)
    args.push('--', prompt)
    const counted = new Set<string>()
    function read(event: Record<string, unknown>): CliUpdate | undefined {
      if (event.type === 'error') {
        const error = event.error
        const data = isObject(error) && isObject(error.data) ? error.data : error
        return { failure: 'OpenCode turn failed', diagnostic: diagnostic(data) ?? diagnostic(error) ?? diagnostic(event) }
      }
      if (!isObject(event.part)) return
      const part = event.part
      const id = event.sessionID ?? part.sessionID
      const session = typeof id === 'string' ? id : undefined
      const rawModel = event.model ?? part.model
      const source = isObject(rawModel) ? rawModel : part
      const model = typeof rawModel === 'string' ? rawModel
        : typeof source.providerID === 'string' && typeof source.modelID === 'string'
          ? source.providerID + '/' + source.modelID : source.modelID
      if (event.type === 'step_start') return { session, model, completed: false }
      if (event.type === 'text' && typeof part.text === 'string') return { session, model, log: part.text }
      if (event.type === 'step_finish') {
        // Each model request emits one step. A tool call still needs a follow-up step.
        if (typeof part.id === 'string') {
          if (counted.has(part.id)) return
          counted.add(part.id)
        }
        const tokens = isObject(part.tokens) ? part.tokens : {}
        return {
          session, model, completed: part.reason === 'stop',
          usage: { input: tokens.input, output: tokens.output }
        }
      }
      if (event.type !== 'tool_use' || !isObject(part.state)) return
      const state = part.state
      const call = part.callID ?? part.id ?? part.partID
      if (typeof call !== 'string' || typeof part.tool !== 'string') return
      const status = state.status === 'completed' ? 'ok' : state.status === 'error' ? 'error'
        : state.status === 'running' || state.status === 'pending' ? 'running' : undefined
      if (!status) return
      const time = isObject(state.time) ? state.time : {}
      const durationMs = typeof time.start === 'number' && typeof time.end === 'number'
        ? Math.max(0, time.end - time.start) : undefined
      return { session, model, tool: {
        id: call, name: part.tool, status, durationMs,
        input: preview(state.input), output: preview(state.output ?? state.error)
      } }
    }
    // Override the plan agent's default shell access and plan-file write exception.
    const permission = { '*': 'deny', read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny' }, glob: 'allow', grep: 'allow', list: 'allow' }
    const env = readOnly ? { OPENCODE_CONFIG_CONTENT: JSON.stringify({ agent: { plan: { permission } } }) } : undefined
    return { args, read, env }
  }
}

export class OpenCodeAdapter extends CliAdapter {
  constructor(env: NodeJS.ProcessEnv, refresh: () => void) {
    super(openCode, env, refresh)
  }
}
