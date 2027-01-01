import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { loadConfig } from '../src/config.js'
import { doctor, supported } from '../src/doctor.js'

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'relaydock-doctor-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ports = await Promise.all([0, 1].map(async () => {
    const server = createServer()
    await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    return { port: addr.port, server }
  }))
  const [api, web] = ports
  web!.server.close()
  const path = join(root, 'version check')
  writeFileSync(path, '#!/bin/sh\n[ "$1" = --version ] && [ -z "$RELAYDOCK_TOKEN" ]\n', { mode: 0o700 })
  writeFileSync(join(root, 'relaydock.config.json'), JSON.stringify({
    port: api!.port, webPort: web!.port, dataDir: join(root, 'data'), workspaceRoot: join(root, 'work'),
    executors: { opencode: { enabled: true, bin: path, defaultModel: 'fixture', models: ['one', 'two'] } }
  }))
  const lines: string[] = []
  async function check(env: NodeJS.ProcessEnv = {}) {
    const status = await doctor(loadConfig({ PATH: root, ...env }, root), line => lines.push(line))
    return { status, output: lines.join('\n') }
  }
  return { root, server: api!.server, check }
}

test('doctor checks the Node versions with built-in unflagged SQLite', () => {
  assert.ok(!supported('20.19.0'))
  assert.ok(!supported('22.12.0'))
  assert.ok(supported('22.13.0'))
  assert.ok(!supported('23.3.0'))
  assert.ok(supported('26.15.1'))
})

test('doctor checks the configured CLI and directories, and masks the token from reports and children', async t => {
  const { root, check, server } = await fixture(t)
  server.close()
  const secret = randomUUID()
  const { status, output } = await check({ RELAYDOCK_TOKEN: secret })
  assert.equal(status, 0)
  assert.ok(!output.includes(secret))
  assert.match(output, /TOKEN configured \[env\]/)
  assert.match(output, /opencode on \[config\].*version check \[config\].*--version OK/)
  assert.match(output, /opencode default model: fixture .*config.*models: 2 .*config/)
  assert.match(output, /codex default model: CLI default .*default.*models: 0 .*default/)
  assert.match(output, /WARN.*antigravity off \[default\].*agy/)
  assert.match(output, /Stuck threshold 720000 ms \[default\]/)
  assert.match(output, /PORT .*\[config\] free/)
  assert.deepEqual(readdirSync(join(root, 'data')), [])
  assert.deepEqual(readdirSync(join(root, 'work')), [])
})

test('doctor reports all blockers together, suggests fixes and lets an unset local token remain a warning', async t => {
  const { root, server, check } = await fixture(t)
  t.after(() => { server.close() })
  const bad = join(root, 'bad')
  writeFileSync(bad, '#!/bin/sh\nexit 1\n', { mode: 0o700 })
  const { status, output } = await check({
    RELAYDOCK_CODEX: '1', RELAYDOCK_OPENCODE_BIN: bad, RELAYDOCK_DATA_DIR: bad
  })
  assert.equal(status, 1)
  assert.match(output, /FAIL.*PORT .*unavailable.*free loopback port/)
  assert.match(output, /FAIL.*codex on \[env\].*missing.*CODEX_BIN/)
  assert.match(output, /FAIL.*opencode.*--version failed/)
  assert.match(output, /FAIL.*DATA_DIR .*not writable/)
  assert.match(output, /WARN.*TOKEN unset \[default\].*openssl rand/)
})
