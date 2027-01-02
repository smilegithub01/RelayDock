import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createApp } from '../src/app.js'
import { loadConfig } from '../src/config.js'
import { createModelCatalog } from '../src/modelCatalog.js'

const bin = join(import.meta.dirname, 'fixtures', 'models')
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relaydock-models-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'probes')
  function config(settings: object, extra: NodeJS.ProcessEnv = {}) {
    writeFileSync(join(root, 'relaydock.config.json'), JSON.stringify({
      dataDir: join(root, 'data'), workspaceRoot: join(root, 'work'),
      executors: { opencode: { enabled: true, bin, ...settings } }
    }))
    return loadConfig({ PATH: process.env.PATH, PROBE_FILE: file, ...extra }, root).env
  }
  return { config, file }
}

test('model discovery parses the three CLI formats, deduplicates and filters sensitive output', async () => {
  const catalog = createModelCatalog({
    PATH: process.env.PATH, RELAYDOCK_TOKEN: randomUUID(), FIXTURE_API_KEY: randomUUID(),
    RELAYDOCK_CODEX: '1', RELAYDOCK_OPENCODE: '1', RELAYDOCK_ANTIGRAVITY: '1',
    RELAYDOCK_CODEX_BIN: bin, RELAYDOCK_OPENCODE_BIN: bin, RELAYDOCK_ANTIGRAVITY_BIN: bin
  })
  assert.deepEqual((await catalog('codex')).models, ['fixture-codex'])
  assert.deepEqual((await catalog('antigravity')).models, ['fixture-agy'])
  assert.deepEqual((await catalog('opencode')).models, ['vendor/one', 'vendor/two#fast'])
})

test('the catalog endpoint is lazy, coalesces concurrent reads and only probes enabled CLIs', async t => {
  const { config, file } = fixture(t)
  const env = config({ models: ['fallback'], defaultModel: 'custom', discoverModels: true })
  const { app, shutdown } = createApp(undefined, env)
  t.after(shutdown)
  assert.equal((await app.request('/api/overview')).status, 200)
  assert.equal((await app.request('/api/models?provider=invalid')).status, 400)
  assert.equal((await app.request('/api/models?provider=codex')).status, 409)
  assert.equal(existsSync(file), false)
  const read = async () => (await app.request('/api/models?provider=opencode')).json()
  const [first, second] = await Promise.all([read(), read()])
  assert.deepEqual(first, {
    provider: 'opencode', defaultModel: 'custom', source: 'cli', models: ['vendor/one', 'vendor/two#fast']
  })
  assert.deepEqual(second, first)
  assert.deepEqual(await read(), first)
  assert.equal(readFileSync(file, 'utf8'), 'models --standalone\n')
})

test('demo honors a configured default without launching the disabled CLI', async t => {
  const { config, file } = fixture(t)
  const env = config({ enabled: false, defaultModel: 'vendor/configured' })
  const { app, shutdown } = createApp(undefined, env)
  t.after(shutdown)
  const response = await app.request('/api/tasks/dispatch', {
    method: 'POST', body: JSON.stringify({ provider: 'opencode', taskType: 'general', prompt: 'demo' })
  })
  assert.equal((await response.json()).model, 'vendor/configured')
  assert.equal(existsSync(file), false)
})

test('manual lists skip the CLI, discovery failures use the configured list then only default', async t => {
  const { config, file } = fixture(t)
  const settings = { models: ['manual', 'manual'] }
  const expected = { provider: 'opencode', source: 'configured', models: ['manual'] }
  const manual = createModelCatalog(config(settings))
  assert.deepEqual(await manual('opencode'), expected)
  assert.equal(existsSync(file), false)
  for (const mode of ['failed', 'invalid', 'timeout']) {
    const env = config({ ...settings, discoverModels: true }, { PROBE_MODE: mode })
    const catalog = createModelCatalog(env, mode === 'timeout' ? 150 : 5000)
    const start = Date.now()
    assert.deepEqual(await catalog('opencode'), expected)
    assert.ok(Date.now() - start < 4000)
  }
  const missing = createModelCatalog(config({}, { RELAYDOCK_OPENCODE_BIN: join(file, 'missing') }))
  assert.deepEqual(await missing('opencode'), { provider: 'opencode', source: 'default', models: [] })
  const demo = createModelCatalog({ PATH: process.env.PATH, RELAYDOCK_OPENCODE_BIN: bin })
  assert.deepEqual(await demo('opencode'), { provider: 'opencode', source: 'default', models: [] })
})

test('Claude catalog returns configured choices or native default without invoking a prompt', async t => {
  const { config, file } = fixture(t)
  const env = config({ enabled: false }, {
    RELAYDOCK_CLAUDE: '1', RELAYDOCK_CLAUDE_BIN: bin, RELAYDOCK_CLAUDE_DISCOVER_MODELS: '1',
    RELAYDOCK_CLAUDE_MODEL: 'alias', RELAYDOCK_CLAUDE_MODELS: 'alias,other,alias'
  })
  const { app, shutdown } = createApp(undefined, env)
  t.after(shutdown)
  assert.deepEqual(await (await app.request('/api/models?provider=claude')).json(), {
    provider: 'claude', source: 'configured', defaultModel: 'alias', models: ['alias', 'other']
  })
  const native = createModelCatalog({ ...env, RELAYDOCK_CLAUDE_MODEL: undefined, RELAYDOCK_CLAUDE_MODELS: undefined })
  assert.deepEqual(await native('claude'), { provider: 'claude', source: 'default', models: [] })
  assert.equal(existsSync(file), false)
})
