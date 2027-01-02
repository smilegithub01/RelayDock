import { spawnSync } from 'node:child_process'
import { accessSync, constants, lstatSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cliProviders, type CliProvider } from '@relaydock/protocol'
import { executable, loadConfig } from './config.js'
import { redactor } from './redact.js'

const { packageManager }: { packageManager: string } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'))
const requiredPnpm = packageManager.slice('pnpm@'.length)
const loginHints = {
  claude: 'Check with claude auth status. Sign in with claude auth login.',
  codex: 'Check with codex login status. Sign in with codex login.',
  opencode: 'Review providers with opencode auth list. Sign in with opencode auth login.',
  antigravity: 'Start agy interactively and check the signed-in account.'
} satisfies Record<CliProvider, string>

function pnpmVersion({ PATH, HOME }: NodeJS.ProcessEnv) {
  // Outside the checkout, pnpm cannot switch versions to match packageManager.
  const result = spawnSync('pnpm', ['--version'], {
    cwd: '/', timeout: 5000, encoding: 'utf8',
    env: { PATH, HOME, COREPACK_ENABLE_NETWORK: '0', PNPM_CONFIG_OFFLINE: 'true', NO_UPDATE_NOTIFIER: '1' }
  })
  const version = result.stdout?.trim()
  return result.status === 0 && /^\d+\.\d+\.\d+$/.test(version) ? version : 'unavailable'
}

function available(port: number) {
  return new Promise<boolean>(done => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })
}

// A first run may need to create the directory. Check its nearest existing
// ancestor without leaving directories or probe files in the user's workspace.
function writable(path: string) {
  try {
    while (!lstatSync(path, { throwIfNoEntry: false })) {
      const parent = dirname(path)
      if (parent === path) return false
      path = parent
    }
    accessSync(path, constants.W_OK | constants.X_OK)
    return statSync(path).isDirectory()
  } catch { return false }
}

export function supported(version: string) {
  const [major, minor] = version.split('.').map(Number)
  return major! >= 24 || (major === 22 && minor! >= 13)
}

export async function doctor(config: ReturnType<typeof loadConfig>, print = console.log, installed = false) {
  const { env, sources } = config
  const redact = redactor(env)
  let failures = 0
  let warnings = 0
  function report(ok: boolean, item: string, fix: string, required = true) {
    if (!ok && required) failures++
    if (!ok && !required) warnings++
    const mark = ok ? 'OK' : required ? 'FAIL' : 'WARN'
    print(`[${mark}] ${redact(item)}` + (ok ? '' : ' · ' + fix))
  }
  report(supported(process.versions.node), 'Node ' + process.version, 'Use Node.js 22.13+ on 22.x or Node.js 24+.')
  const version = pnpmVersion(env)
  report(version === requiredPnpm, 'pnpm ' + version, `Run npm install -g pnpm@${requiredPnpm} and check PATH.`)
  if (!cliProviders.some(name => env['RELAYDOCK_' + name.toUpperCase()] === '1'))
    print('[INFO] Demo mode. All new tasks will be simulated.')
  for (const name of cliProviders) {
    const key = 'RELAYDOCK_' + name.toUpperCase()
    const enabled = env[key] === '1'
    const bin = key + '_BIN'
    const command = env[bin]!
    const path = isAbsolute(command) ? command : (env.PATH ?? '').split(delimiter)
      .map(dir => resolve(dir, command)).find(executable)
    const found = !!path && executable(path)
    const item = `${name} ${enabled ? 'on' : 'off'} [${sources[key]}] · ${path ?? command} [${sources[bin]}]`
    const fix = `Install ${name === 'antigravity' ? 'Antigravity' : name} or set ${bin} to its absolute executable path.`
    if (enabled) report(found, item + (found ? ' executable' : ' missing or not executable'), fix)
    else print('[OFF] ' + redact(item) + (found ? ' executable' : ' missing · ' + fix))
    if (found) print('     Login not verified offline. Run as the server user. ' + loginHints[name])
    const models = new Set(env[key + '_MODELS']?.split(',').filter(Boolean))
    const defaultModel = env[key + '_MODEL'] ?? 'CLI default'
    print(redact(`     ${name} default model: ${defaultModel} [${sources[key + '_MODEL']}] · configured models: ${models.size} [${sources[key + '_MODELS']}]`))
  }
  print(`     Stuck threshold ${env.RELAYDOCK_STUCK_THRESHOLD_MS} ms [${sources.RELAYDOCK_STUCK_THRESHOLD_MS}]`)
  for (const key of ['RELAYDOCK_PORT', 'RELAYDOCK_WEB_PORT']) {
    const ok = await available(Number(env[key]))
    report(ok, `${key} ${env[key]} [${sources[key]}] ${ok ? 'free' : 'unavailable'}`, 'Select a free loopback port.')
  }
  for (const key of ['RELAYDOCK_DATA_DIR', 'RELAYDOCK_WORKSPACE_ROOT']) {
    const path = resolve(env[key]!)
    const ok = writable(path)
    report(ok, `${key} ${path} [${sources[key]}] ${ok ? 'writable or creatable' : 'not writable'}`, 'Choose a writable directory.')
  }
  const hasToken = Boolean(env.RELAYDOCK_TOKEN)
  report(hasToken, `RELAYDOCK_TOKEN ${hasToken ? 'configured' : 'unset'} [${sources.RELAYDOCK_TOKEN}]`,
    'Generate one with export RELAYDOCK_TOKEN="$(openssl rand -hex 32)" before serving the dashboard.', installed)
  return failures ? 1 : warnings ? 2 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await doctor(loadConfig(), console.log, process.argv.includes('--installed')) }
  catch (error) {
    console.error('[FAIL]', error instanceof Error ? error.message : 'Could not check configuration.')
    process.exitCode = 1
  }
}
