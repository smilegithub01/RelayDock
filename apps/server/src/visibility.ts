import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readSnapshot, saveSnapshot } from './snapshots.js'
import { join } from 'node:path'
import { HTTPException } from 'hono/http-exception'
import type { CliProvider, VisibilityInput, VisibilityResult } from '@relaydock/protocol'

interface Identity {
  source: CliProvider | 'task'
  external_id: string
}
export interface Candidate extends Identity {
  eligible: boolean
}
interface Marker extends Identity {
  operation: string
}

export function publicId(source: Identity['source'], externalId: string) {
  return source === 'task' ? externalId : createHash('sha256').update(source + '/' + externalId).digest('hex')
}

// Only native identities and undo groups live here. No titles, paths or transcripts.
export class Visibility {
  private readonly path?: string
  private markers = new Map<string, Marker>()
  revision?: string

  constructor(directory?: string) {
    if (!directory) return
    this.path = join(directory, 'visibility.json')
    if (!['', '.bak', '.bak.1'].some(suffix => existsSync(this.path + suffix))) return
    const saved = readSnapshot(this.path, value => {
      const markers = value as Marker[]
      if (!Array.isArray(markers) || !markers.every(marker => typeof marker.source === 'string' &&
          typeof marker.external_id === 'string' && typeof marker.operation === 'string'))
        throw new Error('Invalid visibility snapshot')
      return markers
    })
    for (const marker of saved) this.markers.set(publicId(marker.source, marker.external_id), marker)
  }

  hidden(id: string) { return this.markers.has(id) }

  change(input: VisibilityInput, candidates: Candidate[]): { ids: string[]; result: VisibilityResult } {
    const selected = candidates.filter(candidate => {
      const id = publicId(candidate.source, candidate.external_id)
      const marker = this.markers.get(id)
      switch (input.action) {
        case 'hide': return input.id === id && !marker
        case 'restore': return input.id === id && !!marker
        case 'undo': return marker?.operation === input.operation
        default: return candidate.eligible && !marker
      }
    })
    const ids = selected.map(item => publicId(item.source, item.external_id))
    const count = ids.length
    if (input.action === 'preview' || input.action === 'confirm') {
      const fingerprint = createHash('sha256').update(JSON.stringify([input.scope, ids.toSorted()])).digest('hex')
      if (input.action === 'preview') return { ids: [], result: { count, fingerprint } }
      if (input.fingerprint !== fingerprint)
        throw new HTTPException(409, { message: '列表已变化，请重新预览' })
    }
    if (!count) throw new HTTPException(409, { message: '项目已变化，请刷新列表' })

    const operation = randomUUID()
    const next = new Map(this.markers)
    const hide = input.action === 'hide' || input.action === 'confirm'
    for (const { source, external_id } of selected) {
      const id = publicId(source, external_id)
      if (hide) next.set(id, { source, external_id, operation })
      else next.delete(id)
    }
    if (this.path) saveSnapshot(this.path, [...next.values()])
    this.markers = next
    this.revision = operation
    return { ids, result: { count, ...(hide && { operation }) } }
  }
}
