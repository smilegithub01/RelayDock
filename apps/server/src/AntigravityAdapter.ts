import { commands } from './config.js'
import { CliAdapter } from './CliAdapter.js'
import { diagnostic, isObject, preview } from './cliProcess.js'
import type { CliDriver, CliUpdate } from './cliProcess.js'

const antigravity: CliDriver = {
  provider: 'antigravity', name: 'Antigravity', command: commands.antigravity,
  turn(prompt, session, model, readOnly) {
    const permissions = readOnly ? ['--mode', 'plan', '--sandbox', '--disable-slash-commands'] : ['--dangerously-skip-permissions']
    const args = ['--print', prompt, '--output-format', 'stream-json', ...permissions, '--no-server']
    if (model) args.push('--model', model)
    if (session) args.push('--conversation', session)
    const responses = new Map<number, string>()
    let lastResponse = ''
    function read(event: Record<string, unknown>): CliUpdate | undefined {
      if (event.event === 'init' && typeof event.conversation_id === 'string') {
        return { session: event.conversation_id, model: event.model }
      }
      if (event.event === 'error') return { failure: 'Antigravity error', diagnostic: diagnostic(event.error ?? event) }
      if (event.event === 'result' && isObject(event.result)) {
        const result = event.result
        if (result.status !== 'SUCCESS') {
          return { failure: 'Antigravity turn failed', diagnostic: diagnostic(result.error ?? result) ?? diagnostic(result.status) }
        }
        // Result usage already includes every agent_response step in this turn.
        const usage = isObject(result.usage) ? result.usage : {}
        const response = typeof result.response === 'string' ? result.response.trim() : ''
        return {
          completed: true, model: result.model, session: typeof result.conversation_id === 'string' ? result.conversation_id : undefined,
          log: response !== lastResponse ? response : undefined,
          usage: { input: usage.input_tokens, output: usage.output_tokens }
        }
      }
      if (event.event !== 'step_update' || !isObject(event.step_update)) return
      const step = event.step_update
      const index = step.step_index
      if (typeof index !== 'number') return
      if (step.step_type === 'agent_response') {
        const text = (responses.get(index) ?? '') + (typeof step.text_delta === 'string' ? step.text_delta : '')
        const reply = { id: String(index), text }
        if (step.state === 'ACTIVE') {
          responses.set(index, text)
          if (text) return { reply }
        } else if (step.state === 'DONE') {
          responses.delete(index)
          if (text.trim()) {
            lastResponse = text.trim()
            return { log: lastResponse, reply }
          }
        }
        return
      }
      if (step.step_type !== 'tool') return
      const info = isObject(step.tool_info) ? step.tool_info : {}
      const name = step.tool_name ?? info.name
      if (typeof name !== 'string') return
      const status = step.state === 'ACTIVE' ? 'running' : step.state === 'DONE' ? 'ok'
        : step.state === 'FAILED' || step.state === 'ERROR' ? 'error' : undefined
      if (!status) return
      return { tool: {
        id: String(index), name, status,
        input: preview(info.parameters), output: preview(info.output ?? step.error),
        durationMs: typeof step.duration_seconds === 'number' ? Math.round(step.duration_seconds * 1000) : undefined
      } }
    }
    return { args, read }
  }
}

export class AntigravityAdapter extends CliAdapter {
  constructor(env: NodeJS.ProcessEnv, refresh: () => void) {
    super(antigravity, env, refresh)
  }
}
