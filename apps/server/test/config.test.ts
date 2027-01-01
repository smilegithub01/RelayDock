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
  assert.throws(() => loadConfig({ RELAYDOCK_ANTIGRAVITY: 'yes' }, root), /ANTIGRAVITY = "yes".*enable/)
  assert.throws(() => loadConfig({ RELAYDOCK_CODEX_BIN: 'codex' }, root), /CODEX_BIN = "codex".*absolute/)
  assert.throws(() => loadConfig({ RELAYDOCK_PORT: 'x' }, root), /PORT = "x".*65535/)
})
