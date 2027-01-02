import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { commands, loadConfig } from '../apps/server/src/config.ts'

const [phase, envError] = process.argv.slice(2)
const env = process.env
const summary = { phase, branch: null, commit: null, pass: 0, fail: 0, skip: 0 }
function report(result, name, reason) {
  summary[result]++
  console.log(result.toUpperCase(), name, '-', reason)
}
function check(name, ok, pass, fail) {
  report(ok ? 'pass' : 'fail', name, ok ? pass : fail)
}
function git(...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
  }).trim()
}
function read(path) {
  try { return statSync(path).isFile() ? readFileSync(path, 'utf8') : null }
  catch { return null }
}

function tunnelOrigin() {
  const path = env.RELAYDOCK_TUNNEL_URL_FILE || join(homedir(), '.config/relaydock/tunnel-url')
  try {
    if (!statSync(path).isFile()) throw new Error()
    const raw = readFileSync(path, 'utf8').trim()
    const url = new URL(raw.includes('://') ? raw : 'https://' + raw)
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' ||
        url.search || url.hash) throw new Error()
    return url
  } catch (error) {
    if (error.code === 'ENOENT') report('skip', 'tunnel', 'no tunnel URL file')
    else report('fail', 'tunnel', 'unreadable or invalid tunnel URL file')
  }
}

// Inspect literal entries without executing the private Vite config. Comments,
// longer hostnames and allowedHosts: true are not explicit allowlist entries.
async function allowsHost(source, hostname) {
  const { default: ts } = await import('typescript')
  const file = ts.createSourceFile('vite.config.ts', source, ts.ScriptTarget.Latest)
  const lists = new Map()
  function visit(node, section) {
    if (ts.isPropertyAssignment(node)) {
      const key = node.name.text
      if (key === 'preview' || key === 'server') section = key
      if (key === 'allowedHosts') {
        const value = node.initializer
        lists.set(section, ts.isArrayLiteralExpression(value) && value.elements.some(item =>
          ts.isStringLiteralLike(item) && item.text.toLowerCase() === hostname))
      }
    }
    ts.forEachChild(node, child => visit(child, section))
  }
  visit(file)
  return lists.get('preview') ?? lists.get('server') ?? lists.get(undefined)
}

function executors(enabled) {
  const names = env.RELAYDOCK_GATE_EXPECT_EXECUTORS?.trim()
  if (!names) return report('skip', 'executors', 'no expected executors configured')
  for (const name of new Set(names.split(',').map(item => item.trim()))) {
    if (!Object.hasOwn(commands, name)) {
      report('fail', 'executor', 'unknown executor in RELAYDOCK_GATE_EXPECT_EXECUTORS')
      continue
    }
    const key = 'RELAYDOCK_' + name.toUpperCase()
    if (phase === 'pre') check(name, env[key] === '1', key + ' enabled', key + ' missing or disabled')
    else check(name, enabled?.[name] === true, 'enabled in overview', 'not enabled in overview')
  }
}

async function pre() {
  if (env.RELAYDOCK_ENV_FILE) report('pass', 'env', 'private file loaded')
  else if (env.RELAYDOCK_GATE_REQUIRE_ENV === '1') report('fail', 'env', 'RELAYDOCK_ENV_FILE required')
  else report('skip', 'env', 'no private file configured')
  const config = read(env.RELAYDOCK_VITE_CONFIG || 'apps/web/vite.config.ts')
  if (env.RELAYDOCK_VITE_CONFIG) check('vite', config !== null, 'config readable', 'config missing or unreadable')
  const tunnel = tunnelOrigin()
  if (tunnel) check('allowedHosts', config && await allowsHost(config, tunnel.hostname),
    'tunnel hostname listed', 'explicit tunnel hostname missing')
  executors()
  check('checkout', summary.branch && !git('status', '--porcelain'), 'clean branch', 'dirty or detached checkout')
}

// Never redirect credentials or send them outside the local API. Report only
// status codes, even for non-JSON errors from the server or a tunnel provider.
async function request(url, expected, name, options = {}) {
  let response
  try {
    response = await fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(10000) })
  } catch {
    report('fail', name, 'unreachable or timed out')
    return
  }
  const status = 'HTTP ' + response.status
  check(name, response.status === expected, status, status + ', expected ' + expected)
  if (response.status === 429) throw new Error()
  if (response.status !== 200 || response.status !== expected) {
    await response.body?.cancel()
    return
  }
  return response
}

function mainAsset(html) {
  const tag = html?.match(/<script\b(?=[^>]*\btype=["']module["'])[^>]*>/i)?.[0]
  return tag?.match(/\bsrc=["']\/?(assets\/[\w.-]+\.js)["']/i)?.[1]
}

function checkBuild(web, tunnel) {
  const dist = 'apps/web/dist'
  const html = read(join(dist, 'index.html'))
  const asset = mainAsset(html)
  const match = asset && statSync(join(dist, asset), { throwIfNoEntry: false })?.isFile() &&
    mainAsset(web) === asset && (tunnel === undefined || mainAsset(tunnel) === asset)
  check('asset', match, 'served index matches ' + (asset && basename(asset)), 'main JS missing or mismatched')
  check('viewport', /<meta\b[^>]*\bname=["']viewport["']/i.test(html), 'meta present', 'meta missing')
  const styles = html?.matchAll(/<link\b[^>]*\bhref=["']\/?(assets\/[\w.-]+\.css)["']/gi) ?? []
  check('safe-area', Array.from(styles).some(([, path]) => /env\(\s*safe-area-inset-/.test(read(join(dist, path)))),
    'CSS present', 'CSS missing')
}

async function pushConfig(api, headers) {
  const response = await request(api + '/api/push/config', 200, 'push config', { headers })
  const config = await response?.json().catch(() => null)
  // push.ts generates and persists the key. The subject has a built-in HTTPS default.
  const subject = env.RELAYDOCK_VAPID_SUBJECT
  check('VAPID', typeof config?.publicKey === 'string' && config.publicKey.trim() &&
    (!subject || /^(mailto:|https:\/\/)\S+$/.test(subject)), 'configured', 'key missing or invalid subject')
  if (env.RELAYDOCK_GATE_TEST_PUSH !== '1' || summary.fail) return
  const endpoint = env.RELAYDOCK_GATE_PUSH_ENDPOINT
  if (!endpoint) return report('fail', 'test push', 'subscription endpoint required')
  await request(api + '/api/push/test', 200, 'test push', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint })
  })
}

async function post() {
  const { env: config } = loadConfig(env, process.cwd())
  const api = 'http://127.0.0.1:' + config.RELAYDOCK_PORT
  const web = await request('http://127.0.0.1:' + config.RELAYDOCK_WEB_PORT + '/', 200, 'web')
  const index = await web?.text()
  await request(api + '/api/overview', 401, 'anonymous overview')
  const token = env.RELAYDOCK_TOKEN
  const headers = { Authorization: 'Bearer ' + token }
  if (!token) report('fail', 'authenticated overview', 'RELAYDOCK_TOKEN missing')
  else {
    const response = await request(api + '/api/overview', 200, 'authenticated overview', { headers })
    const overview = await response?.json().catch(() => null)
    check('overview', overview?.resources?.enabled, 'resources present', 'invalid overview')
    if (env.RELAYDOCK_GATE_EXPECT_EXECUTORS?.trim())
      check('mode', overview?.resources?.mode === 'real', 'real executors', 'demo or unavailable')
    executors(overview?.resources?.enabled)
  }
  const tunnel = tunnelOrigin()
  let remote
  if (tunnel) {
    const response = await request(tunnel.origin + '/', 200, 'tunnel web')
    remote = await response?.text() ?? ''
    await request(tunnel.origin + '/api/overview', 401, 'tunnel anonymous overview')
  }
  checkBuild(index, remote)
  if (token) await pushConfig(api, headers)
}

try {
  summary.commit = git('rev-parse', 'HEAD')
  summary.branch = git('branch', '--show-current')
  if (envError) report('fail', 'env', 'cannot load RELAYDOCK_ENV_FILE')
  else if (phase === 'pre') await pre()
  else await post()
} catch {
  if (!summary.fail) report('fail', 'gate', 'could not complete checks, verify checkout and configuration')
}
console.log(JSON.stringify({ ...summary, ok: summary.fail === 0 }))
if (summary.fail) process.exitCode = 1
