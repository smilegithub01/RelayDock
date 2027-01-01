import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cliProviders } from '@relaydock/protocol'
import { executable, loadConfig } from './config.js'
import { childEnvironment } from './cliWorkspace.js'
import { createModelCatalog } from './modelCatalog.js'
import { redactor } from './redact.js'

function available(port: number) {
  return new Promise<boolean>(done => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })
}

function writable(path: string) {
  try {
    mkdirSync(path, { recursive: true, mode: 0o700 })
    const probe = join(path, '.relaydock-doctor-' + randomUUID())
    writeFileSync(probe, 'ok', { flag: 'wx', mode: 0o600 })
    unlinkSync(probe)
    return true
  } catch { return false }
}

export function supported(version: string) {
  // node:sqlite is available without a flag starting in 22.13 / 23.4.
  const [major, minor] = version.split('.').map(Number)
  return major! > 23 || (major === 23 && minor! >= 4) || (major === 22 && minor! >= 13)
}

export async function doctor(config: ReturnType<typeof loadConfig>, print = console.log) {
  const { env, sources } = config
  const redact = redactor(env)
  let failures = 0
  function report(ok: boolean, item: string, fix: string, required = true) {
    if (!ok && required) failures++
    const mark = ok ? 'OK' : required ? 'FAIL' : 'WARN'
    print(`[${mark}] ${redact(item)}` + (ok ? '' : ' · ' + fix))
  }
  report(supported(process.versions.node), 'Node ' + process.version, 'Install Node 22.13+ or a current LTS release.')
  const child = childEnvironment(env)
  const catalog = createModelCatalog(env)
  for (const name of cliProviders) {
    const key = 'RELAYDOCK_' + name.toUpperCase()
    const enabled = env[key] === '1'
    const bin = key + '_BIN'
    const command = env[bin]!
    const path = isAbsolute(command) ? command : (env.PATH ?? '').split(delimiter)
      .map(dir => resolve(dir, command)).find(executable)
    const found = path && executable(path)
    // Never print arbitrary CLI output or pass the hub token to a child.
    const result = found && spawnSync(path, ['--version'], {
      env: child, timeout: 8000, killSignal: 'SIGKILL', stdio: 'ignore', shell: false
    })
    const ok = result && result.status === 0
    const item = `${name} ${enabled ? 'on' : 'off'} [${sources[key]}] · ${path ?? command} [${sources[bin]}]`
    const version = found ? '--version ' + (ok ? 'OK' : 'failed') : 'not executable or missing from PATH'
    report(Boolean(ok), item + ' · ' + version, `Install ${name} or set ${bin} to its absolute executable path.`, enabled)
    const { models, source, defaultModel } = await catalog(name)
    const listSource = source === 'configured' ? sources[key + '_MODELS'] : source
    print(redact(`     ${name} default model: ${defaultModel ?? 'CLI default'} [${sources[key + '_MODEL']}] · models: ${models.length} [${listSource}]`))
  }
  print(`     Stuck threshold ${env.RELAYDOCK_STUCK_THRESHOLD_MS} ms [${sources.RELAYDOCK_STUCK_THRESHOLD_MS}]`)
  for (const key of ['RELAYDOCK_PORT', 'RELAYDOCK_WEB_PORT']) {
    const ok = await available(Number(env[key]))
    report(ok, `${key} ${env[key]} [${sources[key]}] ${ok ? 'free' : 'unavailable'}`, 'Select a free loopback port.')
  }
  for (const key of ['RELAYDOCK_DATA_DIR', 'RELAYDOCK_WORKSPACE_ROOT']) {
    const path = resolve(env[key]!)
    const ok = writable(path)
    report(ok, `${key} ${path} [${sources[key]}] ${ok ? 'writable' : 'not writable'}`, 'Choose a writable directory.')
  }
  const hasToken = Boolean(env.RELAYDOCK_TOKEN)
  report(hasToken, `RELAYDOCK_TOKEN ${hasToken ? 'configured' : 'unset'} [${sources.RELAYDOCK_TOKEN}]`,
    'Local use only. Generate one with export RELAYDOCK_TOKEN="$(openssl rand -hex 32)"', false)
  return failures ? 1 : 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await doctor(loadConfig()) }
  catch (error) {
    console.error('[FAIL]', error instanceof Error ? error.message : 'Could not check configuration.')
    process.exitCode = 1
  }
}
