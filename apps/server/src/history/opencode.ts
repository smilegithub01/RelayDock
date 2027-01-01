import { snapshot } from './sqlite.js'
import { content, iso, object, parsed, string, Transcript } from './transcript.js'

export function openCode(path: string, mask: (text: string) => string, accept: (doc: Transcript) => void,
  skip: () => void, only?: string) {
  return snapshot(path, db => {
    const v2 = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_v2'").get()
    const sessions = db.prepare(`SELECT id,directory,time_updated FROM ${v2 ? 'session_v2' : 'session'}
      WHERE (? IS NULL OR id=?)`)
    const messages = db.prepare(v2
      ? 'SELECT id,type,data,time_created FROM session_message WHERE session_id=? ORDER BY seq'
      : 'SELECT id,data,time_created FROM message WHERE session_id=? ORDER BY time_created,id')
    const parts = db.prepare(v2
      ? 'SELECT data FROM session_part WHERE message_id=? ORDER BY ordinal'
      : 'SELECT data FROM part WHERE message_id=? ORDER BY time_created,id')
    for (const session of sessions.iterate(only ?? null, only ?? null)) {
      try {
        const doc = new Transcript('opencode', mask)
        doc.session = string(session.id)
        doc.directory = string(session.directory)
        doc.updatedAt = iso(session.time_updated)
        for (const row of messages.iterate(doc.session)) {
          const msg = parsed(string(row.data))
          const role = row.type ?? msg.role
          const time = object(msg.time)
          const ts = iso(time.created ?? row.time_created)
          const items = parts.all(string(row.id)).map(p => parsed(string(p.data)))
          if (role === 'user') {
            doc.user(string(msg.text) || content(items.filter(p => p.type === 'text' && !p.synthetic)), ts)
          } else if (role === 'assistant') {
            for (const item of items) {
              if (item.type === 'text') doc.reply(string(item.text), iso(time.completed))
              if (item.type !== 'tool') continue
              const state = object(item.state)
              const timing = object(item.time ?? state.time)
              const call = string(item.id ?? item.callID)
              doc.tool(call, string(item.name ?? item.tool), state.input, iso(timing.created ?? timing.start))
              if (state.status !== 'running' && state.status !== 'pending') {
                doc.result(call, state.output ?? state.error ?? state.content, state.status === 'error',
                  iso(timing.completed ?? timing.end))
              }
            }
            doc.usage(msg.tokens)
            if (msg.error) doc.finish(iso(time.completed), 'failed')
          } else if (role === 'idle') doc.finish(ts, msg.outcome === 'succeeded' ? 'completed' : 'failed')
        }
        accept(doc)
      } catch { skip() }
    }
  })
}
