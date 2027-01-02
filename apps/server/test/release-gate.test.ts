import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const index = '<meta name="viewport"><script type="module" src="/assets/index-abc.js"></script>' +
  '<link rel="stylesheet" href="/assets/index.css">'

async function listen(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { server, port: address.port }
}

async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'release gate-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'checkout')
  const dist = join(cwd, 'apps/web/dist')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  for (const name of ['scripts', 'node_modules']) symlinkSync(join(root, name), join(cwd, name))
  writeFileSync(join(cwd, '.gitignore'), 'dist/\nnode_modules\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'fixture')
  git('add', '.gitignore', 'scripts')
  git('-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false',
    'commit', '-qm', 'fixture')
  const commit = git('rev-parse', 'HEAD')
  writeFileSync(join(dist, 'index.html'), index)
  writeFileSync(join(dist, 'assets/index-abc.js'), '// fixture')
  writeFileSync(join(dist, 'assets/index.css'), 'body{padding:env(safe-area-inset-top)}')

  const token = randomUUID()
  const publicKey = randomUUID()
  const state = { pushes: 0, mode: 'real', enabled: true, index, leaked: false }
  const api = await listen(t, (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
    if (req.url === '/api/overview') return res.end(JSON.stringify({
      resources: { mode: state.mode, enabled: { codex: state.enabled, antigravity: true, opencode: true } }
    }))
    if (req.url === '/api/push/config') return res.end(JSON.stringify({ publicKey }))
    if (req.url === '/api/push/test' && req.method === 'POST') {
      state.pushes++
      return res.end(JSON.stringify({ subscribed: true }))
    }
    res.writeHead(404).end()
  })
  const web = await listen(t, (req, res) => {
    if (req.headers.authorization) state.leaked = true
    if (req.url === '/api/overview') return res.writeHead(401).end()
    res.end(state.index)
  })
  const tunnel = join(home, 'tunnel-url')
  const vite = join(home, 'vite.config.ts')
  const file = join(home, 'release.env')
  writeFileSync(tunnel, 'http://127.0.0.1:' + web.port)
  writeFileSync(vite, 'export default { preview: { allowedHosts: ["127.0.0.1"] } }')
  writeFileSync(file, [
    'RELAYDOCK_TOKEN=' + token, 'RELAYDOCK_PORT=' + api.port, 'RELAYDOCK_WEB_PORT=' + web.port,
    'RELAYDOCK_OPENCODE=1', 'RELAYDOCK_CODEX=1', 'RELAYDOCK_ANTIGRAVITY=1'
  ].join('\n'))

  async function run(phase: 'pre' | 'post', extra: NodeJS.ProcessEnv = {}) {
    const child = spawn('scripts/release-gate.sh', [phase], {
      cwd, env: {
        PATH: process.env.PATH, HOME: home, RELAYDOCK_ENV_FILE: file, RELAYDOCK_GATE_REQUIRE_ENV: '1',
        RELAYDOCK_TUNNEL_URL_FILE: tunnel, RELAYDOCK_VITE_CONFIG: vite,
        RELAYDOCK_GATE_EXPECT_EXECUTORS: 'codex,antigravity,opencode', ...extra
      }
    })
    let output = ''
    child.stdout.on('data', data => { output += data })
    child.stderr.on('data', data => { output += data })
    const [code] = await once(child, 'close')
    assert.ok(!output.includes(token) && !output.includes(publicKey) && !state.leaked)
    const summary = JSON.parse(output.trim().split('\n').at(-1)!)
    assert.equal(summary.phase, phase)
    assert.equal(summary.branch, 'fixture')
    assert.equal(summary.commit, commit)
    for (const result of ['pass', 'skip', 'fail']) {
      assert.equal(summary[result], output.split('\n').filter(line => line.startsWith(result.toUpperCase() + ' ')).length)
    }
    assert.equal(summary.ok, summary.fail === 0)
    assert.equal(code, summary.ok ? 0 : 1, output)
    return { output, code, skips: summary.skip }
  }
  return { run, cwd, dist, file, vite, tunnel, state }
}

test('release gate passes pre and post with real-mode fixtures and only tests push on opt-in', async t => {
  const { run, state } = await fixture(t)
  for (const phase of ['pre', 'post'] as const) {
    const result = await run(phase)
    assert.equal(result.code, 0, result.output)
    assert.equal(result.skips, 0)
  }
  assert.equal(state.pushes, 0)
  const result = await run('post', { RELAYDOCK_GATE_TEST_PUSH: '1', RELAYDOCK_GATE_PUSH_ENDPOINT: 'fixture' })
  assert.equal(result.code, 0, result.output)
  assert.equal(state.pushes, 1)
})

test('release gate rejects missing explicit allowedHosts even with comments or a longer host', async t => {
  const { run, vite, tunnel } = await fixture(t)
  writeFileSync(tunnel, 'https://phone.example.org')
  writeFileSync(vite, '// phone.example.org\nexport default { preview: { allowedHosts: ["phone.example.org.invalid"] } }')
  assert.match((await run('pre')).output, /FAIL allowedHosts/)
  writeFileSync(vite, 'export default { preview: { allowedHosts: true } }')
  assert.match((await run('pre')).output, /FAIL allowedHosts/)
})

test('release gate rejects missing executor switches, required or unreadable env, and a dirty tree', async t => {
  const { run, file, cwd, tunnel } = await fixture(t)
  rmSync(tunnel)
  writeFileSync(file, 'RELAYDOCK_CODEX=0')
  const { output } = await run('pre')
  assert.match(output, /FAIL codex/)
  assert.match(output, /FAIL opencode/)
  assert.match((await run('pre', { RELAYDOCK_ENV_FILE: '' })).output, /FAIL env/)
  rmSync(file)
  assert.match((await run('pre')).output, /FAIL env/)
  writeFileSync(file, '')
  writeFileSync(join(cwd, 'dirty'), '')
  assert.match((await run('pre')).output, /FAIL checkout/)
})

test('release gate fails when a configured tunnel is unreachable', async t => {
  const { run, tunnel } = await fixture(t)
  const { server, port } = await listen(t, () => {})
  server.close()
  await once(server, 'close')
  writeFileSync(tunnel, 'http://127.0.0.1:' + port)
  const { output } = await run('post')
  assert.match(output, /FAIL tunnel web/)
  assert.match(output, /FAIL tunnel anonymous overview/)
})

test('release gate skips a missing tunnel without failing either phase', async t => {
  const { run, tunnel } = await fixture(t)
  rmSync(tunnel)
  for (const phase of ['pre', 'post'] as const) {
    const result = await run(phase)
    assert.equal(result.code, 0, result.output)
    assert.equal(result.skips, 1)
    assert.match(result.output, /SKIP tunnel - no tunnel URL file/)
  }
})

test('release gate fails on demo mode, disabled executors and stale JS', async t => {
  const { run, state } = await fixture(t)
  state.mode = 'demo'
  assert.match((await run('post')).output, /FAIL mode/)
  state.mode = 'real'
  state.enabled = false
  state.index = index.replace('index-abc', 'index-old')
  const { output } = await run('post')
  assert.match(output, /FAIL codex/)
  assert.match(output, /FAIL asset/)
})

test('release gate rejects missing mobile styles, viewport and invalid push settings', async t => {
  const { run, dist, state } = await fixture(t)
  writeFileSync(join(dist, 'index.html'), index.replace('viewport', 'description'))
  writeFileSync(join(dist, 'assets/index.css'), 'body{}')
  const { output } = await run('post', { RELAYDOCK_VAPID_SUBJECT: 'invalid', RELAYDOCK_GATE_TEST_PUSH: '1' })
  assert.match(output, /FAIL viewport/)
  assert.match(output, /FAIL safe-area/)
  assert.match(output, /FAIL VAPID/)
  assert.equal(state.pushes, 0)
})
