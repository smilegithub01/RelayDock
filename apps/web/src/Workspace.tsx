import { useEffect, useState } from 'react'
import { providers } from '@relaydock/protocol'
import type { HubSettings, Overview, ResourceSnapshot } from '@relaydock/protocol'
import { api } from './feed'
import { money, Panel, Progress, ProviderIcon, providerNames, useCommand } from './shared'

function countdown(date: string, now: number) {
  const seconds = Math.max(0, Math.floor((Date.parse(date) - now) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':')
}

export function Quotas({ overview }: { overview: Overview }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])
  const { global, providerQuotas } = overview.resources
  return <>
    <Panel className="mb-5">
      <div className="row justify-between gap-3 flex-wrap mb-3">
        <h2>Session budget</h2>
        <b>{money(global.sessionCostUsd)} / {money(global.sessionBudgetUsd)}</b>
      </div>
      <Progress percent={100 * global.sessionCostUsd / global.sessionBudgetUsd}/>
      {global.sessionCostUsd >= global.sessionBudgetUsd && <p className="mt-3 removed">Budget threshold reached</p>}
    </Panel>
    <div className="quota-grid">
      {providers.map(provider => {
        const quota = providerQuotas[provider]
        const tasks = overview.tasks.filter(task => task.provider === provider && task.executor === quota.executor)
        if (quota.executor !== 'mock') return <Panel key={provider}>
          <h2 className="row gap-2"><ProviderIcon provider={provider}/>{providerNames[provider]} CLI
            <small className="ml-auto">{quota.online ? 'Enabled' : 'Off'}</small>
          </h2>
          <p className="mt-5 mb-2">{quota.usedTokens.toLocaleString()} tokens this session</p>
          <small>Input and output tokens reported by {providerNames[provider]}. No billing data.</small>
          {tasks.map(({ id, metrics, title }) => 'input_tokens' in metrics && <p className="row justify-between gap-3 mt-2" key={id}>
            <span>{title}</span><span>{(metrics.input_tokens + metrics.output_tokens).toLocaleString()}</span>
          </p>)}
        </Panel>
        const pct = 100 * quota.usedTokens / quota.dailyLimitTokens
        const cost = tasks.reduce((total, task) => total + ('cost_usd' in task.metrics ? task.metrics.cost_usd : 0), 0)
        return <Panel key={provider}>
          <h2 className="row gap-2"><ProviderIcon provider={provider}/>{providerNames[provider]}
            <small className="ml-auto">{quota.online ? 'Enabled' : 'Off'}</small>
          </h2>
          <p className="mt-5 mb-2">{quota.usedTokens.toLocaleString()} / {quota.dailyLimitTokens.toLocaleString()} tokens</p>
          <Progress percent={pct} color={pct >= 90 ? 'var(--amber)' : 'var(--sky)'}/>
          <p className="row justify-between muted mt-2 text-sm">
            <span>{pct.toFixed(1)}%</span>Resets in {countdown(quota.resetAt, now)}
          </p>
          <details>
            <summary>Session cost <span>{money(cost)}</span></summary>
            {tasks.map(task => <p className="row justify-between gap-3" key={task.id}>
              <span>{task.title}</span><span>{'cost_usd' in task.metrics && money(task.metrics.cost_usd)}</span>
            </p>)}
            {!tasks.length && <small>No tasks this session.</small>}
          </details>
        </Panel>
      })}
    </div>
  </>
}

function initialSettings(resources: ResourceSnapshot): HubSettings {
  const { maxSlots, sessionBudgetUsd } = resources.global
  const enabled = Object.fromEntries(providers.map(p => [p, resources.providerQuotas[p].online])) as HubSettings['enabled']
  return { enabled, maxSlots, sessionBudgetUsd }
}

export function Settings({ resources }: { resources: ResourceSnapshot }) {
  const [draft, setDraft] = useState<HubSettings>()
  const config = draft ?? initialSettings(resources)
  const { run, message, busy } = useCommand()
  return <form className="settings" onSubmit={event => {
    event.preventDefault()
    void run(async () => {
      await api.configure(config)
      setDraft(undefined)
      return 'Hub settings saved for this session'
    })
  }}>
    <Panel>
      <h2>Adapters</h2>
      <p className="muted mt-2 mb-5">{providers.some(p => resources.providerQuotas[p].executor !== 'mock')
        ? 'CLI adapters can run local commands with the server account’s permissions.'
        : 'All providers run through MockAdapter.'} Switch a provider off to block new work. Running tasks can finish.</p>
      {providers.map(key => <label key={key} className="row gap-3 switch">
        <ProviderIcon provider={key}/>{providerNames[key]}
        <small>{resources.providerQuotas[key].executor === 'mock' ? 'Demo' : 'CLI'}</small>
        <input type="checkbox" role="switch" className="ml-auto" checked={config.enabled[key]}
          onChange={e => setDraft({ ...config, enabled: { ...config.enabled, [key]: e.target.checked } })}/>
      </label>)}
    </Panel>
    <Panel>
      <h2>Session limits</h2>
      <label>Concurrent slots
        <input className="field" type="number" min={1} max={32} required value={config.maxSlots || ''}
          onChange={e => setDraft({ ...config, maxSlots: Number(e.target.value) })}/>
      </label>
      <label>Budget threshold (USD)
        <input className="field" type="number" min={0.01} step={0.01} max={100000} required value={config.sessionBudgetUsd || ''}
          onChange={e => setDraft({ ...config, sessionBudgetUsd: Number(e.target.value) })}/>
      </label>
      <p className="muted my-4">The budget triggers a visual warning. Limits and switches reset when the hub restarts.</p>
      <button className="primary" disabled={busy || !draft}>Save changes</button>
      {message && <p className="feedback mt-3" role="status">{message}</p>}
    </Panel>
  </form>
}
