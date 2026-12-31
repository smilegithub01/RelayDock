import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { CodexProcess } from '../src/codexProcess.js'
import { childEnvironment, CodexWorkspace } from '../src/codexWorkspace.js'

async function setupEnv(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'relaydock-'))
  t.after(() => rm(root, { recursive: true }))
  return {
    PATH: join(import.meta.dirname, 'fixtures') + ':' + process.env.PATH,
    RELAYDOCK_TOKEN: randomUUID(), RELAYDOCK_WORKSPACE_ROOT: root,
    RELAYDOCK_CODEX: '1'
  }
}

test('stdin is literal, Git indexes new files and the resumed revision separately', async t => {
  const config = await setupEnv(t)
  const env = childEnvironment(config)
  const workspace = new CodexWorkspace(config.RELAYDOCK_WORKSPACE_ROOT, 't_test', env)
  const { signal } = new AbortController()
  await workspace.init(signal)
  const process = new CodexProcess()
  let thread: string | undefined
  const prompt = `"double"; touch injected; echo 'single' $(touch injected)`
  const run = (text: string) => process.run(workspace.cwd, env, text, thread, event => {
    if (typeof event.thread_id === 'string') thread = event.thread_id
  })
  assert.equal(await run(prompt), undefined)
  assert.ok(thread)
  assert.equal(await readFile(join(workspace.cwd, 'hello world.txt'), 'utf8'), prompt + '\n')
  assert.equal(existsSync(join(workspace.cwd, 'injected')), false)
  const [created] = await workspace.changes(signal)
  assert.equal(created?.filePath, 'hello world.txt')
  assert.equal(created.additions, 1)
  assert.equal(await run('revision'), undefined)
  const [revised] = await workspace.changes(signal)
  assert.equal(revised?.deletions, 1)
  assert.match(revised.patch, /\+revision/)
  assert.deepEqual(await workspace.changes(signal), [])
})
