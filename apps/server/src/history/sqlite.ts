import { copyFile, lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Even a read-only SQLite handle can create or update -shm alongside a WAL.
// Open only a private snapshot, including committed frames still in the WAL.
export async function snapshot<T>(source: string, read: (db: DatabaseSync) => T) {
  const dir = await mkdtemp(join(tmpdir(), 'relaydock-history-'))
  const file = join(dir, 'history.db')
  try {
    for (const suffix of ['', '-wal']) {
      try {
        if (!(await lstat(source + suffix)).isFile()) throw new Error('Expected database file')
        await copyFile(source + suffix, file + suffix)
      } catch (error) {
        if (!suffix || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
      return read(db)
    } finally { db.close() }
  } finally { await rm(dir, { recursive: true, force: true }) }
}
