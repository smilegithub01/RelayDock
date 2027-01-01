import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { content, iso, object, parsed, string, Transcript } from './transcript.js'

// Codex writes the same messages both as response items and UI notifications.
// Use notifications only for older rollouts that have no response items.
export async function codex(path: string, mask: (text: string) => string) {
  const doc = new Transcript('codex', mask)
  const fallback = new Transcript('codex', mask)
  const file = createReadStream(path, { encoding: 'utf8' })
  try {
    for await (const line of createInterface({ input: file, crlfDelay: Infinity })) {
      if (!line.trim()) continue
      const event = parsed(line)
      const p = object(event.payload)
      const ts = iso(event.timestamp)
      doc.updatedAt = ts ?? doc.updatedAt
      if (event.type === 'session_meta') {
        // Forked rollouts may contain their parent's metadata further down.
        if (doc.session) continue
        doc.session = string(p.id ?? p.session_id)
        doc.directory = string(p.cwd)
      } else if (event.type === 'turn_context') {
        doc.directory = string(p.cwd) || doc.directory
      } else if (event.type === 'response_item') {
        const call = string(p.call_id)
        switch (p.type) {
          case 'message': {
            const text = content(p.content)
            if (p.role === 'user' && !/^(?:# AGENTS\.md instructions|<(?:environment_context|turn_aborted|subagent_notification|permissions instructions)>)/.test(text)) {
              doc.user(text, ts)
            }
            if (p.role === 'assistant' && p.channel !== 'analysis') doc.reply(text, ts)
            break
          }
          case 'function_call': case 'custom_tool_call':
            doc.tool(call, string(p.name), p.arguments ?? p.input, ts)
            break
          case 'function_call_output': case 'custom_tool_call_output':
            doc.result(call, p.output, p.status === 'failed' || /(?:exit code|exited with code)\s*:?\s*[1-9]/i.test(content(p.output)), ts)
            break
        }
      } else if (event.type === 'token_usage_record') {
        doc.usage(p.turn_token_usage, true)
      } else if (event.type === 'event_msg') {
        if (p.type === 'user_message') fallback.user(string(p.message), ts)
        if (p.type === 'agent_message') fallback.reply(string(p.message), ts)
        if (p.type === 'task_complete') doc.finish(ts, p.error ? 'failed' : 'completed')
        if (p.type === 'turn_aborted') doc.finish(ts, 'stopped')
      }
    }
  } finally { file.destroy() }
  if (doc.turn) return doc
  return Object.assign(fallback, { session: doc.session, directory: doc.directory, updatedAt: doc.updatedAt })
}
