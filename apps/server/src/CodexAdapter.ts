import { commands } from './config.js'
import { CliAdapter } from './CliAdapter.js'
import { diagnostic, isObject } from './cliProcess.js'
import type { CliDriver, CliUpdate } from './cliProcess.js'

function read(event: Record<string, unknown>): CliUpdate | undefined {
  if (event.type === 'thread.started' && typeof event.thread_id === 'string')
    return { session: event.thread_id, model: event.model }
  if (event.type === 'turn.started') return { model: event.model }
  if (event.type === 'turn.completed') {
    const usage = isObject(event.usage) ? event.usage : {}
    return { completed: true, model: event.model, usage: { input: usage.input_tokens, output: usage.output_tokens } }
  }
  if (event.type === 'error' || event.type === 'turn.failed') {
    return {
      failure: event.type === 'turn.failed' ? 'Codex turn failed' : undefined,
      diagnostic: diagnostic(event.error) ?? diagnostic(event)
    }
  }
  const item = event.item
  if (!isObject(item) || (event.type !== 'item.started' && event.type !== 'item.completed')) return
  if (event.type === 'item.completed') {
    if (item.type === 'agent_message' && typeof item.text === 'string') return { log: item.text, model: item.model ?? event.model }
    if (item.type === 'error' && typeof item.message === 'string') return { diagnostic: item.message }
  }
  if (item.type !== 'command_execution' || typeof item.id !== 'string') return
  const ok = item.exit_code === 0 || (item.exit_code == null && item.status === 'completed')
  return { tool: {
    id: item.id, name: 'Shell', status: event.type === 'item.started' ? 'running' : ok ? 'ok' : 'error',
    input: typeof item.command === 'string' ? item.command : undefined,
    output: typeof item.aggregated_output === 'string' ? item.aggregated_output : undefined
  } }
}

export const codexDriver: CliDriver = {
  provider: 'codex', command: commands.codex, name: 'Codex',
  turn(prompt, session, model, readOnly) {
    const args = ['exec']
    if (readOnly) args.push('--sandbox', 'read-only', '-c', 'approval_policy="never"')
    if (session) args.push('resume')
    args.push('--json')
    if (!readOnly) args.push('--dangerously-bypass-approvals-and-sandbox')
    if (model) args.push('--model', model)
    args.push('--', ...(session ? [session] : []), '-')
    return { args, stdin: prompt, read }
  }
}

export class CodexAdapter extends CliAdapter {
  constructor(env: NodeJS.ProcessEnv, refresh: () => void) {
    super(codexDriver, env, refresh)
  }
}
