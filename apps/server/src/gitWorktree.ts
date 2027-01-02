import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { TaskWorktree } from '@relaydock/protocol'

const execute = promisify(execFile)
const backoff = [200, 400, 800]

export class WorktreeError extends Error {
  constructor(message: string, readonly status: 400 | 409 = 409) { super(message) }
}

export async function withGitLockRetry<T>(operation: () => Promise<T>, sleep = (ms: number) => delay(ms)): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation() }
    catch (error) {
      const ms = backoff[attempt]
      const stderr = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
      if (ms === undefined || !/\.lock['"]?: File exists|another git process|cannot lock ref .*: is at .* but expected/i.test(stderr))
        throw error
      await sleep(ms)
    }
  }
}

async function git(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) {
  const { stdout } = await execute('git', ['--no-optional-locks', '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false', ...args], { cwd, env: { ...env, LC_ALL: 'C' }, timeout: 30000 })
  return stdout
}

async function repository(cwd: string, env: NodeJS.ProcessEnv) {
  const info = await git(cwd, env, 'rev-parse', '--show-toplevel', '--path-format=absolute',
    '--git-common-dir', '--symbolic-full-name', 'HEAD')
  const [root, common, ref, end] = info.split('\n')
  if (!root || !common || !ref || end !== '') throw new Error('Invalid repository')
  return { root, common, ref }
}

function names(common: string, id: string) {
  const short = id.slice(2, 15)
  return { branch: 'relaydock/' + short, path: join(common, 'relaydock-' + short) }
}

// Keep the checkout in the source repository without introducing untracked
// files or changing its ignore rules. Demo only performs this read-only probe.
export async function planWorktree(cwd: string, id: string, env: NodeJS.ProcessEnv,
  redact: (value: string) => string): Promise<TaskWorktree> {
  const { common, ref } = await withGitLockRetry(() => repository(cwd, env)).catch(() => {
    throw new WorktreeError('worktree requires a Git working directory with a commit', 400)
  })
  const { branch, path } = names(common, id)
  if (redact(path) !== path) throw new WorktreeError('Worktree path contains sensitive information', 400)
  const baseRef = ref.startsWith('refs/heads/') && redact(ref) === ref ? ref : null
  return { branch, path, baseRef, cleanup: 'unchecked', mergeTree: null }
}

export async function createWorktree(cwd: string, tree: TaskWorktree, env: NodeJS.ProcessEnv) {
  try {
    await withGitLockRetry(() => git(cwd, env, 'worktree', 'add', '-b', tree.branch, tree.path, 'HEAD'))
  } catch {
    throw new WorktreeError('Git worktree creation failed. Check repository locks, branch and path.')
  }
}

// Never trust a path alone after a restart, a manual checkout or a move.
export async function verifyWorktree(id: string, cwd: string, tree: TaskWorktree, env: NodeJS.ProcessEnv) {
  const { root, common, ref } = await repository(cwd, env)
  const expected = names(common, id)
  if (tree.cleanup === 'removed' || cwd !== root || cwd !== tree.path || cwd !== expected.path ||
      tree.branch !== expected.branch || ref !== 'refs/heads/' + tree.branch || await realpath(cwd) !== cwd)
    throw new WorktreeError('Worktree identity changed')
}

async function mergeTree(tree: TaskWorktree, env: NodeJS.ProcessEnv) {
  if (!tree.baseRef?.startsWith('refs/heads/')) return null
  // --write-tree returns 1 for conflicts and writes the result tree first.
  // Unsupported Git versions and command errors must never look like conflicts.
  const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})\n/
  try {
    const base = tree.baseRef
    const output = await withGitLockRetry(() => git(tree.path, env, 'merge-tree', '--write-tree', base, 'HEAD'))
    return oid.test(output) ? true : null
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 1 &&
        'stdout' in error && oid.test(String(error.stdout))) return false
    throw error
  }
}

export async function checkWorktree(id: string, cwd: string, tree: TaskWorktree, env: NodeJS.ProcessEnv,
  remove = false): Promise<TaskWorktree> {
  const unchecked: TaskWorktree = { ...tree, cleanup: 'unchecked', mergeTree: null }
  const dirty: TaskWorktree = { ...unchecked, cleanup: 'dirty' }
  const status = () => git(cwd, env, 'status', '--porcelain', '--untracked-files=all', '--ignored=matching',
    '--ignore-submodules=none')
  try {
    return await withGitLockRetry(async (): Promise<TaskWorktree> => {
      await verifyWorktree(id, cwd, tree, env)
      if (await status()) return dirty
      const clean: TaskWorktree = { ...tree, cleanup: 'clean', mergeTree: await mergeTree(tree, env).catch(() => null) }
      if (!remove) return clean
      // Recheck even on retries. Never force removal, prune or delete the branch.
      if (await status()) return dirty
      await git(dirname(cwd), env, 'worktree', 'remove', '--', cwd)
      return { ...clean, cleanup: 'removed' }
    })
  } catch {
    return unchecked
  }
}
