import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { snapshot } from './sqlite.js'
import { content, iso, object, parsed, string, Transcript } from './transcript.js'

// agy stores protobuf steps in SQLite. Decode only known, public fields.
// In particular, never serialize gen_metadata, model traces or raw blobs.
function fields(bytes = new Uint8Array(0) as Uint8Array) {
  let offset = 0
  function take(n: number) {
    const start = offset
    offset += n
    if (offset > bytes.length) throw new Error('Truncated protobuf')
    return bytes.subarray(start, offset)
  }
  function integer() {
    let value = 0
    for (let shift = 0; shift < 64; shift += 7) {
      const byte = take(1)[0]!
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
    throw new Error('Invalid varint')
  }
  const data = new Map<number, Uint8Array>()
  const values = new Map<number, number>()
  while (offset < bytes.length) {
    const tag = integer()
    const key = tag >>> 3
    switch (tag & 7) {
      case 0: values.set(key, integer()); break
      case 1: take(8); break
      case 2: data.set(key, take(integer())); break
      case 5: take(4); break
      default: throw new Error('Unknown protobuf encoding')
    }
  }
  return {
    number: (key: number) => values.get(key),
    text: (key: number) => new TextDecoder('utf-8', { fatal: true }).decode(data.get(key)),
    nested: (key: number) => fields(data.get(key))
  }
}

function timestamp(value: ReturnType<typeof fields>) {
  const seconds = value.number(1)
  if (seconds !== undefined) return iso(seconds * 1000 + (value.number(2) ?? 0) / 1e6)
}

async function native(path: string, doc: Transcript) {
  await snapshot(path, db => {
    doc.session = string(db.prepare('SELECT cascade_id FROM trajectory_meta').get()?.cascade_id)
    for (const row of db.prepare('SELECT step_type,status,step_payload FROM steps ORDER BY idx').iterate()) {
      if (!(row.step_payload instanceof Uint8Array)) throw new Error('Missing step')
      const step = fields(row.step_payload)
      const meta = step.nested(5)
      const start = timestamp(meta.nested(1))
      const end = timestamp(meta.nested(8))
      doc.updatedAt = end ?? start ?? doc.updatedAt
      if (row.step_type === 14) doc.user(step.nested(19).text(2), start)
      if (row.step_type === 15) {
        const reply = step.nested(20)
        doc.reply(reply.text(8) || reply.text(1), end)
      }
      if (row.step_type === 132) {
        const call = meta.nested(4)
        doc.tool(call.text(1), call.text(2), call.text(3), start)
        doc.result(call.text(1), step.nested(140).nested(2).text(1), row.status !== 3, end)
      }
      if (row.step_type === 17) doc.finish(start, 'failed')
    }
  })
  try {
    const value = await snapshot(join(dirname(path), '..', 'conversation_summaries.db'), db =>
      db.prepare('SELECT workspace_uris FROM conversation_summaries WHERE conversation_id=?').get(doc.session))
    const uris: unknown = JSON.parse(string(value?.workspace_uris))
    if (Array.isArray(uris) && typeof uris[0] === 'string') doc.directory = fileURLToPath(uris[0])
  } catch { /* A standalone database can lack workspace metadata. */ }
}

export async function antigravity(path: string, mask: (text: string) => string) {
  const doc = new Transcript('antigravity', mask)
  if (path.endsWith('.db')) await native(path, doc)
  else {
    const source = parsed(await readFile(path, 'utf8'))
    doc.session = string(source.conversationId ?? source.conversation_id ?? source.id)
    doc.directory = string(source.cwd ?? source.workspace)
    const rows = source.messages ?? source.steps
    if (!Array.isArray(rows)) throw new Error('Invalid transcript')
    for (const raw of rows) {
      const row = object(raw)
      const ts = iso(row.timestamp)
      const text = content(row.content ?? row.text)
      switch (row.role ?? row.type) {
        case 'user': case 'user_input': doc.user(text, ts); break
        case 'assistant': case 'agent': case 'agent_response': doc.reply(text, ts); doc.usage(row.usage); break
        case 'tool':
          doc.tool(string(row.id), string(row.name), row.input, ts)
          doc.result(string(row.id), row.output ?? text, row.status === 'error', iso(row.finishedAt))
          break
      }
      doc.updatedAt = ts ?? doc.updatedAt
    }
    doc.updatedAt = iso(source.updatedAt) ?? doc.updatedAt
  }
  return doc
}
