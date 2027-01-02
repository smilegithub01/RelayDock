import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cliProviders } from '@relaydock/protocol'
import type { AgentProvider, CliProvider, ModelCatalog } from '@relaydock/protocol'
import { isObject } from './cliProcess.js'
import { childEnvironment } from './cliWorkspace.js'
import { commands } from './config.js'
import { isModelId } from './modelId.js'
import { redactor } from './redact.js'

const execute = promisify(execFile)
const args = {
  // Use the configured Claude catalog so discovery cannot start a paid prompt.
  claude: undefined,
  opencode: ['models', '--standalone'],
  antigravity: ['models'],
  codex: ['debug', 'models']
} satisfies Record<CliProvider, string[] | undefined>

function parse(provider: CliProvider, stdout: string): unknown[] {
  if (provider === 'codex') {
    const catalog: unknown = JSON.parse(stdout)
    if (!isObject(catalog) || !Array.isArray(catalog.models)) return []
    return catalog.models.filter(isObject)
      .filter(item => !item.visibility || item.visibility === 'list')
      .map(item => item.slug)
  }
  const lines = stdout.split(/\r?\n/)
  // agy emits ID<TAB>display name. Discard diagnostics and free-form descriptions.
  return provider === 'antigravity'
    ? lines.filter(line => line.includes('\t')).map(line => line.split('\t', 1)[0])
    : lines.filter(line => /^[^/]+\/.+/.test(line))
}

// This cache belongs to one hub. Neither startup nor overview reads launch a CLI.
export function createModelCatalog(env: NodeJS.ProcessEnv, timeout = 5000) {
  const child = childEnvironment(env)
  const redact = redactor(env)
  const ids = (items: unknown[]) => [...new Set(items.filter((item): item is string => isModelId(item, redact)))]
  const cache = new Map<CliProvider, { expires: number; result: Promise<ModelCatalog> }>()

  async function load(provider: CliProvider): Promise<ModelCatalog> {
    const prefix = 'RELAYDOCK_' + provider.toUpperCase()
    const configured = env[prefix + '_MODELS']
    const defaultModel = env[prefix + '_MODEL']
    const base = { provider, ...(isModelId(defaultModel, redact) && { defaultModel }) }
    const discover = env[prefix + '_DISCOVER_MODELS'] ?? (configured === undefined ? '1' : '0')
    const listArgs = args[provider]
    if (listArgs && env[prefix] === '1' && discover === '1') {
      try {
        const { stdout } = await execute(env[prefix + '_BIN'] ?? commands[provider], listArgs, {
          env: child, timeout, killSignal: 'SIGKILL', shell: false, maxBuffer: 4 * 1024 * 1024
        })
        const models = ids(parse(provider, stdout))
        if (models.length) return { ...base, models, source: 'cli' }
      } catch { /* Timeout, missing command and invalid output all use the configured fallback. */ }
    }
    const models = ids(configured?.split(',') ?? [])
    return { ...base, models, source: models.length ? 'configured' : 'default' }
  }

  return (provider: AgentProvider): Promise<ModelCatalog> => {
    const cli = cliProviders.find(name => name === provider)
    if (!cli) return Promise.resolve({ provider, models: [], source: 'default' })
    const current = cache.get(cli)
    if (current && current.expires > Date.now()) return current.result
    const result = load(cli)
    cache.set(cli, { result, expires: Date.now() + 300_000 })
    return result
  }
}
