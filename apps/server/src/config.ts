import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CliProvider } from '@relaydock/protocol'
import { isModelId } from './modelId.js'
import { redactor } from './redact.js'
import { defaultTimeZone, usageDay } from './usage.js'

// Explicit demo runs use only MockAdapter and in-memory storage, even in a configured checkout.
export const demoEnv: NodeJS.ProcessEnv = { RELAYDOCK_PORT: '8790', RELAYDOCK_WEB_PORT: '5173' }

export const defaultStuckThresholdMs = 12 * 60 * 1000

export function dashboardConfig(env: NodeJS.ProcessEnv) {
  const timeZone = env.RELAYDOCK_TIME_ZONE ?? defaultTimeZone
  const hostLabel = env.RELAYDOCK_HOST_LABEL
  const redact = redactor(env)
  if (hostLabel !== undefined && (!hostLabel.trim() || /[\r\n\0]/.test(hostLabel) || redact(hostLabel) !== hostLabel))
    throw new Error('hostLabel / RELAYDOCK_HOST_LABEL must be a public, non-empty single line.')
  let day: Intl.DateTimeFormat
  try { day = usageDay(timeZone) }
  catch { throw new Error('timeZone / RELAYDOCK_TIME_ZONE must be a valid time zone, e.g. UTC.') }
  return { timeZone, day, hostLabel: hostLabel?.trim(), hostname: redact(hostname()) }
}

export const commands = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode' } satisfies Record<CliProvider, string>
const root = fileURLToPath(new URL('../../../', import.meta.url))
const filename = 'relaydock.config.json'
type Source = 'env' | 'config' | 'default'

function read(directory: string): unknown {
  try {
    return JSON.parse(readFileSync(join(directory, filename), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    // JSON parser errors can include file contents.
    throw new Error(filename + (error instanceof SyntaxError
      ? ' contains invalid JSON. Check quotes, commas and braces.'
      : ' cannot be read. Check file permissions.'))
  }
}

export function executable(path: string) {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

// Resolve once at each process entry point. Adapters keep the same environment
// interface for direct launches, restored tasks and embedded test hubs.
export function loadConfig(input: NodeJS.ProcessEnv = process.env, directory = root) {
  const env = { ...input }
  const sources: Record<string, Source> = {}
  const redact = redactor(input)
  function invalid(field: string, value: unknown, fix: string): never {
    const shown = /token|secret|password|key/i.test(field) || (value && typeof value === 'object')
      ? '[redacted]' : JSON.stringify(value)
    throw new Error(redact(`${field} = ${shown}. ${fix} Run pnpm run doctor after editing.`))
  }
  function object(field: string, raw: unknown, keys: string[]): Record<string, unknown> {
    if (raw === undefined) return {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid(field, raw, 'Use a JSON object.')
    for (const [key, value] of Object.entries(raw)) {
      if (!keys.includes(key)) invalid(field + '.' + key, value, 'Allowed fields are ' + keys.join(', ') + '.')
    }
    return raw as Record<string, unknown>
  }
  function set(key: string, value: string | undefined, fallback: string) {
    sources[key] = input[key] !== undefined ? 'env' : value !== undefined ? 'config' : 'default'
    env[key] = input[key] ?? value ?? fallback
    return env[key]
  }
  function port(key: string, field: string, fallback: string) {
    const raw = config[field]
    const fix = 'Use an integer from 1 to 65535.'
    if (raw !== undefined && (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > 65535))
      invalid(field, raw, fix)
    const value = set(key, raw?.toString(), fallback)
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) invalid(key, value, fix)
  }
  function absolute(field: string, value: unknown) {
    if (value === undefined) return
    if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0'))
      invalid(field, value, 'Use an absolute path without ~ or variables.')
    return value
  }
  const config = object(filename, read(directory), [
    'workspaceRoot', 'dataDir', 'port', 'webPort', 'timeZone', 'hostLabel', 'stuckThresholdMs', 'executors'
  ])
  for (const [key, field] of [['RELAYDOCK_TIME_ZONE', 'timeZone'], ['RELAYDOCK_HOST_LABEL', 'hostLabel']] as const) {
    const value = config[field]
    if (value !== undefined && typeof value !== 'string') invalid(field, '[redacted]', 'Use a string.')
    if (field === 'timeZone') set(key, value, defaultTimeZone)
    else if (value !== undefined || input[key] !== undefined) set(key, value, '')
  }
  dashboardConfig(env)
  const threshold = config.stuckThresholdMs
  const thresholdFix = 'Use a positive integer number of milliseconds.'
  if (threshold !== undefined && (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 1))
    invalid('stuckThresholdMs', threshold, thresholdFix)
  const raw = set('RELAYDOCK_STUCK_THRESHOLD_MS', threshold?.toString(), String(defaultStuckThresholdMs))
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1)
    invalid('RELAYDOCK_STUCK_THRESHOLD_MS', raw, thresholdFix)
  port('RELAYDOCK_PORT', 'port', '8787')
  port('RELAYDOCK_WEB_PORT', 'webPort', '4173')
  if (Number(env.RELAYDOCK_PORT) === Number(env.RELAYDOCK_WEB_PORT))
    invalid('webPort / RELAYDOCK_WEB_PORT', env.RELAYDOCK_WEB_PORT, 'Choose a different port from the API.')
  for (const [key, field, path] of [
    ['RELAYDOCK_DATA_DIR', 'dataDir', '.local/share/relaydock'],
    ['RELAYDOCK_WORKSPACE_ROOT', 'workspaceRoot', 'work/relaydock-workspaces']
  ] as const) {
    const value = set(key, absolute(field, config[field]), join(homedir(), path))
    // Existing deployments may use a relative environment path.
    if (!value.trim() || value.includes('\0')) invalid(key, value, 'Set a directory path or unset the variable.')
  }
  const executors = object('executors', config.executors, Object.keys(commands))
  for (const [name, command] of Object.entries(commands)) {
    const field = 'executors.' + name
    const key = 'RELAYDOCK_' + name.toUpperCase()
    const { enabled, bin, defaultModel, models, discoverModels } = object(field, executors[name],
      ['enabled', 'bin', 'defaultModel', 'models', 'discoverModels'])
    if (enabled !== undefined && typeof enabled !== 'boolean') invalid(field + '.enabled', enabled, 'Use true or false.')
    const flag = set(key, enabled === undefined ? undefined : enabled ? '1' : '0', '0')
    if (flag !== '0' && flag !== '1') invalid(key, flag, 'Set 1 to enable or 0 to disable.')
    const binKey = key + '_BIN'
    const path = set(binKey, absolute(field + '.bin', bin), command)
    if (sources[binKey] === 'env') absolute(binKey, path)
    const modelKey = key + '_MODEL'
    const modelsKey = key + '_MODELS'
    const modelFix = 'Use a model ID without spaces or shell operators.'
    if (defaultModel !== undefined && !isModelId(defaultModel, redact))
      invalid(field + '.defaultModel', '[redacted]', modelFix)
    if (input[modelKey] !== undefined && !isModelId(input[modelKey], redact))
      invalid(modelKey, '[redacted]', modelFix)
    if (!set(modelKey, defaultModel, '')) delete env[modelKey]
    if (models !== undefined && (!Array.isArray(models) || !models.every(id => isModelId(id, redact))))
      invalid(field + '.models', '[redacted]', 'Use an array of model IDs.')
    const list = set(modelsKey, models?.join(','), '')
    if (list && !list.split(',').every(id => isModelId(id, redact)))
      invalid(modelsKey, '[redacted]', 'Use comma-separated model IDs.')
    if (discoverModels !== undefined && typeof discoverModels !== 'boolean')
      invalid(field + '.discoverModels', discoverModels, 'Use true or false.')
    const discoveryKey = key + '_DISCOVER_MODELS'
    const discover = set(discoveryKey, discoverModels === undefined ? undefined : discoverModels ? '1' : '0',
      sources[modelsKey] === 'default' ? '1' : '0')
    if (discover !== '0' && discover !== '1') invalid(discoveryKey, discover, 'Set 1 to discover or 0 to disable.')
    for (const suffix of ['_MAX', '_TIMEOUT_MS']) {
      const value = input[key + suffix]
      if (value !== undefined && (!Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 2147483647))
        invalid(key + suffix, value, 'Use a positive integer up to 2147483647.')
    }
  }
  sources.RELAYDOCK_TOKEN = input.RELAYDOCK_TOKEN ? 'env' : 'default'
  if (input.RELAYDOCK_TOKEN && !/^[!-~]+$/.test(input.RELAYDOCK_TOKEN))
    invalid('RELAYDOCK_TOKEN', undefined, 'Use printable ASCII without spaces.')
  return { env, sources }
}

export function startupEnv(demo = false): NodeJS.ProcessEnv {
  if (demo) {
    const { timeZone, hostLabel } = dashboardConfig(process.env)
    return { ...demoEnv, RELAYDOCK_TIME_ZONE: timeZone, RELAYDOCK_HOST_LABEL: hostLabel }
  }
  const { env, sources } = loadConfig()
  for (const name of Object.keys(commands)) {
    const key = 'RELAYDOCK_' + name.toUpperCase()
    const bin = key + '_BIN'
    if (env[key] === '1' && sources[bin] !== 'default' && !executable(env[bin]!)) {
      const field = sources[bin] === 'env' ? bin : 'executors.' + name + '.bin'
      throw new Error(redactor(env)(field + ' = ' + env[bin] + '. Set the absolute path of an executable file and run pnpm run doctor.'))
    }
  }
  return env
}
