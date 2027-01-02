import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { loadConfig } from '../src/config.js'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relaydock-config-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'relaydock.config.json')
  return { root, path, write: (config: unknown) => writeFileSync(path, JSON.stringify(config)) }
}

test('env-only startup keeps existing defaults and never mutates the process environment', t => {
  const { root } = fixture(t)
  const input = { RELAYDOCK_CODEX: '1', RELAYDOCK_DATA_DIR: 'local', RELAYDOCK_OPENCODE_MODEL: 'fixture/model' }
  const { env, sources } = loadConfig(input, root)
  assert.equal(env.RELAYDOCK_PORT, '8787')
  assert.equal(env.RELAYDOCK_WEB_PORT, '4173')
  assert.equal(env.RELAYDOCK_CODEX, '1')
  assert.equal(env.RELAYDOCK_CLAUDE, '0')
  assert.equal(env.RELAYDOCK_CLAUDE_BIN, 'claude')
  assert.equal(env.RELAYDOCK_ANTIGRAVITY_BIN, 'agy')
  assert.equal(env.RELAYDOCK_OPENCODE_MODEL, 'fixture/model')
  assert.equal(env.RELAYDOCK_DATA_DIR, 'local')
  assert.equal(sources.RELAYDOCK_PORT, 'default')
  assert.equal(sources.RELAYDOCK_DATA_DIR, 'env')
  assert.equal(Object.keys(input).length, 3)
})

test('env overrides individual config fields including false and bin paths', t => {
  const { root, write } = fixture(t)
  write({
    port: 9200, webPort: 9201, workspaceRoot: root, dataDir: join(root, 'data'),
    executors: { codex: { enabled: true }, opencode: { enabled: true, bin: '/usr/bin/opencode' } }
  })
  const { env, sources } = loadConfig({
    RELAYDOCK_CODEX: '0', RELAYDOCK_PORT: '9300', RELAYDOCK_OPENCODE_BIN: '/opt/opencode'
  }, root)
  assert.equal(env.RELAYDOCK_PORT, '9300')
  assert.equal(env.RELAYDOCK_WEB_PORT, '9201')
  assert.equal(env.RELAYDOCK_WORKSPACE_ROOT, root)
  assert.equal(env.RELAYDOCK_DATA_DIR, join(root, 'data'))
  assert.equal(env.RELAYDOCK_CODEX, '0')
  assert.equal(env.RELAYDOCK_OPENCODE, '1')
  assert.equal(env.RELAYDOCK_OPENCODE_BIN, '/opt/opencode')
  assert.equal(sources.RELAYDOCK_CODEX, 'env')
  assert.equal(sources.RELAYDOCK_CODEX_BIN, 'default')
  assert.equal(sources.RELAYDOCK_OPENCODE, 'config')
  assert.equal(sources.RELAYDOCK_OPENCODE_BIN, 'env')
})

test('explicit model lists override discovery unless opted in, with field-level env precedence', t => {
  const { root, write } = fixture(t)
  write({ executors: {
    opencode: { defaultModel: 'vendor/default', models: ['vendor/first', 'vendor/next#high'] },
    codex: { models: ['fallback'], discoverModels: true }
  } })
  const { env, sources } = loadConfig({}, root)
  assert.equal(env.RELAYDOCK_OPENCODE_MODEL, 'vendor/default')
  assert.equal(env.RELAYDOCK_OPENCODE_MODELS, 'vendor/first,vendor/next#high')
  assert.equal(sources.RELAYDOCK_OPENCODE_MODEL, 'config')
  assert.equal(env.RELAYDOCK_OPENCODE_DISCOVER_MODELS, '0')
  assert.equal(env.RELAYDOCK_CODEX_DISCOVER_MODELS, '1')
  assert.equal(env.RELAYDOCK_ANTIGRAVITY_DISCOVER_MODELS, '1')
  const override = loadConfig({
    RELAYDOCK_OPENCODE_MODEL: 'new', RELAYDOCK_OPENCODE_MODELS: 'x,y', RELAYDOCK_CODEX_DISCOVER_MODELS: '0'
  }, root)
  assert.equal(override.env.RELAYDOCK_OPENCODE_MODEL, 'new')
  assert.equal(override.env.RELAYDOCK_OPENCODE_MODELS, 'x,y')
  assert.equal(override.sources.RELAYDOCK_OPENCODE_MODELS, 'env')
  assert.equal(override.env.RELAYDOCK_CODEX_DISCOVER_MODELS, '0')
})

test('configuration errors identify the invalid field and fix without exposing secrets or JSON fragments', t => {
  const { root, path, write } = fixture(t)
  const load = () => loadConfig({}, root)
  for (const [config, message] of [
    [{ port: 65536 }, /port = 65536.*65535/],
    [{ webPort: 8787 }, /webPort.*different port/],
    [{ dataDir: null }, /dataDir = null.*absolute/],
    [{ workspaceRoot: 'work' }, /workspaceRoot = "work".*absolute/],
    [{ executors: { codex: { enabled: 1 } } }, /executors.codex.enabled = 1.*true or false/],
    [{ executors: { opencode: { bin: 'opencode' } } }, /executors.opencode.bin = "opencode".*absolute/],
    [{ executors: { opencode: { defaultModel: '--help' } } }, /opencode.defaultModel.*model ID/],
    [{ executors: { codex: { models: ['valid', 'bad id'] } } }, /codex.models.*array/],
    [{ executors: { codex: { models: 'wrong' } } }, /codex.models.*array/],
    [{ executors: { codex: { discoverModels: 1 } } }, /codex.discoverModels.*true or false/],
    [{ executors: { unknown: {} } }, /executors.unknown.*Allowed fields/]
  ] as const) {
    write(config)
    assert.throws(load, message)
  }
  const secret = randomUUID()
  write({ token: secret })
  assert.throws(load, /token = \[redacted\]/)
  writeFileSync(path, secret + ' {')
  assert.throws(load, /invalid JSON/)
  write({})
  assert.throws(() => loadConfig({ RELAYDOCK_CODEX_MODEL: 'bad;id' }, root), /CODEX_MODEL.*model ID/)
  assert.throws(() => loadConfig({ RELAYDOCK_CODEX_MODELS: 'id, ' }, root), /CODEX_MODELS.*comma/)
  assert.throws(() => loadConfig({ RELAYDOCK_ANTIGRAVITY: 'yes' }, root), /ANTIGRAVITY = "yes".*enable/)
  assert.throws(() => loadConfig({ RELAYDOCK_CODEX_BIN: 'codex' }, root), /CODEX_BIN = "codex".*absolute/)
  assert.throws(() => loadConfig({ RELAYDOCK_PORT: 'x' }, root), /PORT = "x".*65535/)
})

test('stuck threshold defaults to 12 minutes, validates milliseconds and prefers the environment', t => {
  const { root, write } = fixture(t)
  const load = (env = {}) => loadConfig(env, root).env.RELAYDOCK_STUCK_THRESHOLD_MS
  assert.equal(load(), '720000')
  write({ stuckThresholdMs: 45000 })
  assert.equal(load(), '45000')
  assert.equal(load({ RELAYDOCK_STUCK_THRESHOLD_MS: '1500' }), '1500')
  for (const value of ['0', '-1', '2.1', '1e3', '', 'NaN'])
    assert.throws(() => load({ RELAYDOCK_STUCK_THRESHOLD_MS: value }), /RELAYDOCK_STUCK_THRESHOLD_MS/)
  for (const stuckThresholdMs of [null, 0, -1, 1.7, '2']) {
    write({ stuckThresholdMs })
    assert.throws(() => load(), /stuckThresholdMs/)
  }
})

test('dashboard settings accept public labels and time zones, with field-level environment overrides', t => {
  const { root, write } = fixture(t)
  const load = (env = {}) => loadConfig(env, root).env
  assert.equal(load().RELAYDOCK_TIME_ZONE, 'Asia/Shanghai')
  write({ timeZone: 'Europe/Berlin', hostLabel: '构建机' })
  assert.equal(load().RELAYDOCK_TIME_ZONE, 'Europe/Berlin')
  assert.equal(load().RELAYDOCK_HOST_LABEL, '构建机')
  const override = load({ RELAYDOCK_TIME_ZONE: 'UTC', RELAYDOCK_HOST_LABEL: 'local' })
  assert.equal(override.RELAYDOCK_TIME_ZONE, 'UTC')
  assert.equal(override.RELAYDOCK_HOST_LABEL, 'local')
  assert.throws(() => load({ RELAYDOCK_TIME_ZONE: 'Invalid/Zone' }), /RELAYDOCK_TIME_ZONE/)
  assert.throws(() => load({ RELAYDOCK_HOST_LABEL: '  ' }), /RELAYDOCK_HOST_LABEL/)
  const secret = randomUUID()
  assert.throws(() => load({ RELAYDOCK_TOKEN: secret, RELAYDOCK_HOST_LABEL: secret }),
    (error: Error) => error.message.includes('HOST_LABEL') && !error.message.includes(secret))
  write({ timeZone: false })
  assert.throws(() => load(), /timeZone/)
  write({ hostLabel: 'two\nlines' })
  assert.throws(() => load(), /hostLabel/)
})
