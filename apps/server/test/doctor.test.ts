import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { loadConfig } from '../src/config.js'
import { doctor, supported } from '../src/doctor.js'

const { packageManager }: { packageManager: string } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
const version = packageManager.split('@')[1]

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
  const path = join(root, 'offline check')
  writeFileSync(path, '#!/bin/sh\n: > "$0.called"\n', { mode: 0o700 })
  writeFileSync(join(root, 'pnpm'), `#!/bin/sh
[ "$1" = --version ] && [ "$COREPACK_ENABLE_NETWORK" = 0 ] && [ "$PNPM_CONFIG_OFFLINE" = true ] &&
[ -z "$RELAYDOCK_TOKEN" ] && echo ${version}
`, { mode: 0o700 })
  writeFileSync(join(root, 'relaydock.config.json'), JSON.stringify({
    port: api!.port, webPort: web!.port, dataDir: join(root, 'data'), workspaceRoot: join(root, 'work'),
    executors: { opencode: { enabled: true, bin: path, defaultModel: 'fixture', models: ['one', 'two'] } }
  }))
  async function check(env: NodeJS.ProcessEnv = {}, installed = false) {
    const lines: string[] = []
    const status = await doctor(loadConfig({ PATH: root, ...env }, root), line => lines.push(line), installed)
    return { status, output: lines.join('\n') }
  }
  return { root, server: api!.server, check }
}

test('doctor matches the Node versions supported by the installer', () => {
  assert.ok(!supported('20.19.0'))
  assert.ok(!supported('22.12.0'))
  assert.ok(supported('22.13.0'))
  assert.ok(!supported('23.3.0'))
  assert.ok(!supported('23.4.0'))
  assert.ok(supported('24.0.0'))
})

test('doctor checks permissions and suggests sign-in without running executors or exposing the token', async t => {
  const { root, check, server } = await fixture(t)
  server.close()
  const secret = randomUUID()
  const { status, output } = await check({ RELAYDOCK_TOKEN: secret, RELAYDOCK_OPENCODE_DISCOVER_MODELS: '1' })
  assert.equal(status, 0)
  assert.ok(!output.includes(secret))
  assert.match(output, /TOKEN configured \[env\]/)
  assert.ok(output.includes('[OK] pnpm ' + version))
  assert.match(output, /opencode on \[config\].*offline check \[config\].*executable/)
  assert.match(output, /Login not verified offline.*opencode auth list/)
  assert.equal(existsSync(join(root, 'offline check.called')), false)
  assert.match(output, /opencode default model: fixture .*config.*models: 2 .*config/)
  assert.match(output, /codex default model: CLI default .*default.*models: 0 .*default/)
  assert.match(output, /OFF.*antigravity off \[default\].*agy/)
  assert.match(output, /Stuck threshold 720000 ms \[default\]/)
  assert.match(output, /PORT .*\[config\] free/)
  assert.equal(existsSync(join(root, 'data')), false)
  assert.equal(existsSync(join(root, 'work')), false)
})

test('doctor reports all blockers together, suggests fixes and lets an unset local token remain a warning', async t => {
  const { root, server, check } = await fixture(t)
  t.after(() => { server.close() })
  const bad = join(root, 'bad')
  writeFileSync(bad, '', { mode: 0o600 })
  const { status, output } = await check({
    RELAYDOCK_CODEX: '1', RELAYDOCK_OPENCODE_BIN: bad, RELAYDOCK_DATA_DIR: bad
  })
  assert.equal(status, 1)
  assert.match(output, /FAIL.*PORT .*unavailable.*free loopback port/)
  assert.match(output, /FAIL.*codex on \[env\].*missing.*CODEX_BIN/)
  assert.match(output, /FAIL.*opencode.*not executable.*OPENCODE_BIN/)
  assert.match(output, /FAIL.*DATA_DIR .*not writable/)
  assert.match(output, /WARN.*TOKEN unset \[default\].*openssl rand/)
})

test('doctor distinguishes local-only warnings, installed token failures and pnpm errors', async t => {
  const { root, server, check } = await fixture(t)
  server.close()
  const local = await check({ RELAYDOCK_OPENCODE: '0' })
  assert.equal(local.status, 2)
  assert.match(local.output, /Demo mode.*simulated/)
  assert.match(local.output, /WARN.*TOKEN unset.*openssl rand/)
  const installed = await check({}, true)
  assert.equal(installed.status, 1)
  assert.match(installed.output, /FAIL.*TOKEN unset/)
  const path = join(root, 'pnpm')
  writeFileSync(path, '#!/bin/sh\necho 1.0.0\n')
  const mismatch = await check()
  assert.equal(mismatch.status, 1)
  assert.match(mismatch.output, /FAIL.*pnpm 1.0.0.*npm install -g pnpm@/)
  rmSync(path)
  const missing = await check()
  assert.equal(missing.status, 1)
  assert.match(missing.output, /FAIL.*pnpm unavailable.*check PATH/)
})
