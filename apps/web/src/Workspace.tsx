import { useState } from 'react'
import { providers, reportedTokens } from '@relaydock/protocol'
import type { HubSettings, Overview, ResourceSnapshot } from '@relaydock/protocol'
import { api } from './feed'
import { Panel, ProviderIcon, providerNames, useCommand } from './shared'

export function Quotas({ overview }: { overview: Overview }) {
  const quotas = Object.values(overview.resources.providerQuotas)
  if (!quotas.length) return <p className="empty">No CLI usage available.</p>
  return <div className="quota-grid">
    {quotas.map(({ executor, usedTokens }) => {
      const tasks = overview.tasks.filter(task => task.executor === executor && reportedTokens(task.metrics) !== undefined)
      return <Panel key={executor}>
        <h2 className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]} CLI</h2>
        {tasks.length ? <>
          <p className="mt-5 mb-2">{usedTokens.toLocaleString()} tokens reported</p>
          <small>Reported input and output across saved tasks.</small>
          {tasks.map(({ id, title, metrics }) => <p className="row justify-between flex-wrap gap-3 mt-2" key={id}>
            <span>{title}</span><span>{reportedTokens(metrics)?.toLocaleString()}</span>
          </p>)}
        </> : <p className="mt-3 muted">No usage reported</p>}
      </Panel>
    })}
  </div>
}

export function Settings({ resources }: { resources: ResourceSnapshot }) {
  const [draft, setDraft] = useState<HubSettings>()
  const config = draft ?? { enabled: resources.enabled, maxSlots: resources.global.maxSlots }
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
      <p className="muted mt-2 mb-5">{resources.mode === 'real'
        ? 'CLI adapters can run local commands with the server account’s permissions.'
        : 'Demo mode simulates every provider.'} Switch a provider off to block new work. Running tasks can finish.</p>
      {providers.filter(key => Object.hasOwn(resources.enabled, key)).map(key => <label key={key} className="row gap-3 switch">
        <ProviderIcon provider={key}/>{providerNames[key]}
        <small>{resources.mode === 'real' ? 'CLI' : 'Demo'}</small>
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
      <p className="muted my-4">Limits and switches reset when the hub restarts.</p>
      <button className="primary" disabled={busy || !draft}>Save changes</button>
      {message && <p className="feedback mt-3" role="status">{message}</p>}
    </Panel>
  </form>
}
