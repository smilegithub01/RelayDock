import { execFile } from 'node:child_process'
import { lstatSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { withGitLockRetry } from './gitWorktree.js'
import type { DiffHunk } from '@relaydock/protocol'

const execute = promisify(execFile)

export function childEnvironment(env: NodeJS.ProcessEnv) {
  // A parent Git hook must not redirect this task's index or working tree.
  return Object.fromEntries(Object.entries(env).filter(([key]) =>
    !key.startsWith('RELAYDOCK_') && !key.startsWith('GIT_')))
}

export class CliWorkspace {
  readonly cwd: string
  private readonly storage: string
  private tree?: string
  private initial?: string

  constructor(private root: string, taskId: string, private env: NodeJS.ProcessEnv, readonly external?: string) {
    if (!/^[\w-]+$/.test(taskId)) throw new Error('Invalid task directory')
    this.storage = join(root, taskId)
    this.cwd = external ?? this.storage
  }

  get baseline() { return this.tree }

  get initialTree() { return this.initial }

  restore(tree: string, initial: string) {
    const valid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
    if (!valid.test(tree) || !valid.test(initial)) throw new Error('Invalid Git baseline')
    this.tree = tree
    this.initial = initial
  }

  available() {
    if (this.external) {
      try { return statSync(this.cwd).isDirectory() }
      catch { return false }
    }
    return lstatSync(this.cwd, { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(join(this.cwd, '.git'), { throwIfNoEntry: false })?.isDirectory()
  }

  private async git(signal: AbortSignal, args: string[], input?: Buffer) {
    // External snapshots must keep both the index and the resulting Git objects
    // out of the project, including when .git is a linked worktree's pointer file.
    const env = this.external ? {
      ...this.env, GIT_INDEX_FILE: join(this.storage, 'index'), GIT_OBJECT_DIRECTORY: join(this.storage, 'objects')
    } : { ...this.env, GIT_INDEX_FILE: join(this.cwd, '.git', 'relaydock-index') }
    if (this.external) args.unshift('-c', 'core.splitIndex=false', '-c', 'core.hooksPath=/dev/null')
    return withGitLockRetry(async () => {
      signal.throwIfAborted()
      const command = execute('git', args, {
        cwd: this.cwd, signal, maxBuffer: 4 * 1024 * 1024, env: { ...env, LC_ALL: 'C' }
      })
      if (input) {
        // A failed Git command may close its pipe early. Its exit status reports the failure.
        command.child.stdin?.on('error', () => {}).end(input)
      }
      return (await command).stdout
    })
  }

  async init(signal: AbortSignal) {
    if (this.external) throw new Error('Cannot initialize an external workspace')
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await mkdir(this.cwd, { mode: 0o700 })
    await this.git(signal, ['init', '-q'])
    this.tree = (await this.git(signal, ['write-tree'])).trim()
    this.initial = this.tree
  }

  async captureBaseline(signal: AbortSignal) {
    if (!this.external) throw new Error('Expected an external workspace')
    const result = await execute('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: this.cwd, env: this.env, signal
    }).catch(error => {
      if (error.code !== 128) throw error
    })
    if (result?.stdout.trim() !== 'true') return
    await mkdir(join(this.storage, 'objects'), { recursive: true, mode: 0o700 })
    this.tree = await this.snapshot(signal)
    this.initial = this.tree
  }

  private async snapshot(signal: AbortSignal) {
    if (this.external) {
      // Only the project's index knows which ignored files are tracked. Read names
      // from it, then snapshot their working copies in a fresh private index.
      const { stdout } = await execute('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false',
        'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], {
        cwd: this.cwd, env: this.env, signal, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024
      })
      await this.git(signal, ['read-tree', '--empty'])
      await this.git(signal, ['update-index', '--add', '--remove', '-z', '--stdin'], stdout)
    } else {
      await this.git(signal, ['add', '-A', '--', '.'])
    }
    return (await this.git(signal, ['write-tree'])).trim()
  }

  async changes(signal: AbortSignal): Promise<DiffHunk[]> {
    // History imports and directories outside a Git worktree have no baseline.
    if (this.external && !this.tree) return []
    if (!this.tree || !this.initial) throw new Error('Missing workspace baseline')
    const next = await this.snapshot(signal)
    if (next === this.tree) return []
    const changes = await this.diff(signal, this.tree, next)
    // The incremental patch still describes this execution. The detail view needs
    // the net patch since dispatch, even after a CLI commits or the server restarts.
    if (this.tree !== this.initial) {
      const totals = await this.diff(signal, this.initial, next, changes.map(change => change.filePath))
      const byPath = new Map(totals.map(total => [total.filePath, total]))
      for (const change of changes) {
        const total = byPath.get(change.filePath)
        if (!total) change.cumulative = null
        else if (change.patch !== total.patch) {
          change.cumulative = { patch: total.patch, additions: total.additions, deletions: total.deletions }
        }
      }
    }
    this.tree = next
    return changes
  }

  private async diff(signal: AbortSignal, from: string, to: string, paths: string[] = []): Promise<DiffHunk[]> {
    const diff = await this.git(signal, ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--relative', '--numstat', '-z', '-p', from, to, '--', ...paths])
    // -z gives exact paths (including spaces and tabs) before the ordered patches.
    const [stats, patches] = diff.split('\0\0')
    if (!stats || !patches) return []
    const sections = patches.split(/(?=^diff --git )/m)
    return stats.split('\0').map((line, i) => {
      const [added, deleted, ...path] = line.split('\t')
      return {
        filePath: path.join('\t'), additions: Number(added) || 0,
        deletions: Number(deleted) || 0, patch: sections[i]!
      }
    })
  }
}
