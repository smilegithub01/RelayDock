import { CliAdapter } from './CliAdapter.js'
import { diagnostic, isObject, preview } from './cliProcess.js'
import type { CliDriver, CliUpdate } from './cliProcess.js'
import { commands } from './config.js'

// Claude reports fresh input, cache writes and cache reads as disjoint counters.
// Only the result covers the whole turn, including requests made between tools.
function resultUsage(value: unknown): CliUpdate['usage'] {
  if (!isObject(value)) return
  const { input_tokens, cache_creation_input_tokens = 0, cache_read_input_tokens = 0 } = value
  const parts = [input_tokens, cache_creation_input_tokens, cache_read_input_tokens]
  const valid = parts.every((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)
  return { input: valid ? parts.reduce((sum, n) => sum + n) : undefined, output: value.output_tokens }
}

const claude: CliDriver = {
  provider: 'claude', name: 'Claude Code', command: commands.claude,
  turn(prompt, session, model, readOnly) {
    const args = ['--print', '--verbose', '--output-format', 'stream-json']
    if (readOnly) args.push('--permission-mode', 'dontAsk', '--tools', 'Read,Glob,Grep', '--strict-mcp-config')
    if (model) args.push('--model', model)
    if (session) args.push('--resume', session)

    const tools = new Map<string, string>()
    let lastReply = ''
    function read(event: Record<string, unknown>): CliUpdate | CliUpdate[] | undefined {
      // A nested agent's replies and model do not describe the parent session.
      if (event.parent_tool_use_id) return
      const session = typeof event.session_id === 'string' && /^[\w][\w.-]{0,255}$/.test(event.session_id)
        ? event.session_id : undefined
      if (event.type === 'system' && event.subtype === 'init') return { session, model: event.model }
      if (event.type === 'error') return { failure: 'Claude Code error', diagnostic: diagnostic(event.error ?? event) }
      if (event.type === 'result') {
        const usage = resultUsage(event.usage)
        const models = isObject(event.modelUsage) ? Object.keys(event.modelUsage) : []
        const model = event.model ?? (models.length === 1 ? models[0] : undefined)
        if (event.is_error || event.subtype !== 'success') {
          const error = Array.isArray(event.errors) ? event.errors[0] : event.error
          return { session, usage, model, failure: 'Claude Code turn failed',
            diagnostic: diagnostic(error) ?? diagnostic(event.result) ?? diagnostic(event.subtype) }
        }
        const result = typeof event.result === 'string' ? event.result.trim() : ''
        return {
          session, completed: true, usage, model,
          log: result && result !== lastReply ? result : undefined
        }
      }

      const { message } = event
      if ((event.type !== 'assistant' && event.type !== 'user') || !isObject(message)) return
      const assistant = event.type === 'assistant'
      const updates: CliUpdate[] = [{ session, model: assistant ? message.model : undefined }]
      if (!Array.isArray(message.content)) return updates
      for (const block of message.content) {
        if (!isObject(block)) continue
        if (assistant && block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          lastReply = block.text.trim()
          updates.push({ log: block.text })
        } else if (assistant && block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
          tools.set(block.id, block.name)
          updates.push({ tool: { id: block.id, name: block.name, status: 'running', input: preview(block.input) } })
        } else if (!assistant && block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
          const id = block.tool_use_id
          const name = tools.get(id)
          if (!name) continue
          tools.delete(id)
          updates.push({ tool: { id, name, status: block.is_error ? 'error' : 'ok', output: preview(block.content) } })
        }
      }
      return updates
    }
    return { args, stdin: prompt, read }
  }
}

export class ClaudeAdapter extends CliAdapter {
  constructor(env: NodeJS.ProcessEnv, refresh: () => void) {
    super(claude, env, refresh)
  }
}
