import { randomUUID } from 'node:crypto'
import {
  closeSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, renameSync, rmSync, writeFileSync
} from 'node:fs'
import { basename, dirname } from 'node:path'

function replace(path: string, text: string, rotate: boolean) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    // Node's flush option fsyncs the file descriptor before closing it.
    writeFileSync(temporary, text, { flag: 'wx', mode: 0o600, flush: true })
    if (rotate) {
      const backup = path + '.bak'
      if (existsSync(path)) {
        // Never move the live file out of the way. After rename the link
        // retains the previous inode, independent of the new primary.
        if (existsSync(backup)) renameSync(backup, backup + '.1')
        linkSync(path, backup)
      } else {
        // A task can spend its entire lifetime with a single checkpoint.
        replace(backup, text, false)
      }
    }
    renameSync(temporary, path)
    if (process.platform !== 'win32') {
      const dir = openSync(dirname(path), 'r')
      try { fsyncSync(dir) } finally { closeSync(dir) }
    }
  } finally {
    rmSync(temporary, { force: true })
  }
}

export function saveSnapshot(path: string, value: unknown, rotate = true) {
  replace(path, JSON.stringify(value), rotate)
}

export function readSnapshot<T>(path: string, decode: (value: unknown) => T): T {
  for (const suffix of ['', '.bak', '.bak.1']) {
    let text: string
    let result: T
    try {
      text = readFileSync(path + suffix, 'utf8')
      result = decode(JSON.parse(text))
    } catch (error) {
      // Only damaged or missing snapshots can be rolled back. Never replace a
      // current file because of a transient I/O or permissions error.
      const code = (error as NodeJS.ErrnoException).code
      if (code && code !== 'ENOENT') throw error
      continue
    }
    if (suffix) {
      console.warn(`Recovered ${basename(path)} from ${basename(path) + suffix} (missing or invalid snapshot)`)
      replace(path, text, false)
    }
    return result
  }
  // Parser errors can contain private prompts or session IDs.
  throw new Error('No valid snapshot or backup for ' + basename(path))
}
