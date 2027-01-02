import { matchesTitle } from '@relaydock/protocol'
import { publicId } from '../visibility.js'
import type { Visibility } from '../visibility.js'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { HistoryProvider, HistoryItem, HistoryPage } from '@relaydock/protocol'
import { redactor } from '../redact.js'
import { codex } from './codex.js'
import { openCode } from './opencode.js'
import { antigravity } from './antigravity.js'
import type { Transcript } from './transcript.js'

interface Entry {
  item: HistoryItem
  path: string
  session: string
}

export async function exists(directory: string) {
  return isAbsolute(directory) && await stat(directory).then(info => info.isDirectory(), () => false)
}

function key(doc: Transcript) {
  return publicId(doc.provider, doc.session)
}

async function scan(env: NodeJS.ProcessEnv, mask: (text: string) => string) {
  const entries = new Map<string, Entry>()
  const skipped = { codex: 0, opencode: 0, antigravity: 0 }
  const home = env.HOME || homedir()
  const index = (path: string, fallback: string) => (doc: Transcript) => {
    if (!doc.turn || !/^[\w][\w.-]{0,255}$/.test(doc.session)) throw new Error('Invalid session')
    const id = key(doc)
    const item = { id, provider: doc.provider, title: doc.turns[0]!.prompt.slice(0, 120), updatedAt: doc.updatedAt ?? fallback }
    entries.set(id, { path, session: doc.session, item })
  }

  async function folder(provider: 'codex' | 'antigravity', directory: string) {
    const paths = await readdir(directory, { withFileTypes: true, recursive: true }).catch(() => [])
    for (const entry of paths) {
      if (!entry.isFile() || !(provider === 'codex' ? /\.jsonl$/ : /\.(json|db|pb)$/).test(entry.name)) continue
      const path = join(entry.parentPath, entry.name)
      try {
        const doc = await (provider === 'codex' ? codex : antigravity)(path, mask)
        index(path, (await stat(path)).mtime.toISOString())(doc)
      } catch { skipped[provider]++ }
    }
  }
  const db = env.RELAYDOCK_OPENCODE_DB ?? join(home, '.local/share/opencode/opencode.db')
  await Promise.all([
    folder('codex', env.RELAYDOCK_CODEX_SESSIONS ?? join(home, '.codex/sessions')),
    folder('antigravity', env.RELAYDOCK_ANTIGRAVITY_CONVERSATIONS ?? join(home, '.gemini/antigravity/conversations')),
    stat(db).then(async info => {
      const skip = () => { skipped.opencode++ }
      await openCode(db, mask, index(db, info.mtime.toISOString()), skip).catch(skip)
    }, () => {})
  ])
  const items = Array.from(entries.values(), e => e.item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { entries, items, skipped }
}

// Keep the private lookup table separate from the API. Never put raw IDs,
// history paths or unselected conversation bodies into overview or SSE.
export function historyIndex(env: NodeJS.ProcessEnv, visibility: Visibility) {
  const mask = redactor(env)
  let cached: ReturnType<typeof scan> | undefined
  let expires = 0
  function get() {
    if (!cached || expires < Date.now()) {
      expires = Date.now() + 60000
      cached = scan(env, mask)
    }
    return cached
  }
  return {
    async candidates() {
      const { entries } = await get()
      const cutoff = Date.now() - 30 * 86400000
      return Array.from(entries.values(), ({ item, session }) => ({
        source: item.provider, external_id: session, eligible: Date.parse(item.updatedAt) < cutoff
      }))
    },
    async page(provider: HistoryProvider | undefined, offset: number, limit: number,
      query: string, hidden: boolean): Promise<HistoryPage> {
      const { items, skipped } = await get()
      const matches = items.filter(item => visibility.hidden(item.id) === hidden &&
        (!provider || item.provider === provider) && matchesTitle(item.title, query))
      return { items: matches.slice(offset, offset + limit), total: matches.length, skipped }
    },
    async load(id: string) {
      const entry = (await get()).entries.get(id)
      if (!entry || visibility.hidden(id)) return
      const { item, path, session } = entry
      let doc: Transcript | undefined
      if (item.provider === 'opencode') {
        await openCode(path, mask, result => { doc = result }, () => {}, session)
      } else doc = await (item.provider === 'codex' ? codex : antigravity)(path, mask)
      if (!doc?.turn || key(doc) !== id) return
      doc.updatedAt ??= item.updatedAt
      return { doc, directory: mask(doc.directory) || undefined, workspaceMissing: !await exists(doc.directory) }
    }
  }
}
