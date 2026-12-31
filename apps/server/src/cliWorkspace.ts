import { execFile } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { DiffHunk } from '@relaydock/protocol'

const execute = promisify(execFile)

export function childEnvironment(env: NodeJS.ProcessEnv) {
  // A parent Git hook must not redirect this task's index or working tree.
  return Object.fromEntries(Object.entries(env).filter(([key]) =>
    !key.startsWith('RELAYDOCK_') && !key.startsWith('GIT_')))
}

export class CliWorkspace {
  readonly cwd: string
  private tree?: string

  constructor(private root: string, taskId: string, private env: NodeJS.ProcessEnv) {
    if (!/^[\w-]+$/.test(taskId)) throw new Error('Invalid task directory')
    this.cwd = join(root, taskId)
  }

  get baseline() { return this.tree }

  restore(tree: string) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree)) throw new Error('Invalid Git baseline')
    this.tree = tree
  }

  available() {
    return lstatSync(this.cwd, { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(join(this.cwd, '.git'), { throwIfNoEntry: false })?.isDirectory()
  }

  private async git(signal: AbortSignal, ...args: string[]) {
    // Keep a private index for snapshots. Leave the CLI's staged changes untouched.
    const { stdout } = await execute('git', args, {
      cwd: this.cwd, signal, maxBuffer: 4 * 1024 * 1024,
      env: { ...this.env, GIT_INDEX_FILE: join(this.cwd, '.git', 'relaydock-index') }
    })
    return stdout
  }

  async init(signal: AbortSignal) {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    await mkdir(this.cwd, { mode: 0o700 })
    await this.git(signal, 'init', '-q')
    this.tree = (await this.git(signal, 'write-tree')).trim()
  }

  async changes(signal: AbortSignal): Promise<DiffHunk[]> {
    if (!this.tree) throw new Error('Missing workspace baseline')
    await this.git(signal, 'add', '-A', '--', '.')
    const next = (await this.git(signal, 'write-tree')).trim()
    if (next === this.tree) return []
    const diff = await this.git(signal, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames',
      '--numstat', '-z', '-p', this.tree, next, '--')
    this.tree = next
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
