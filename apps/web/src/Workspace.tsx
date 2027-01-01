import { useEffect, useState } from 'react'
import { providers, reportedTokens } from '@relaydock/protocol'
import type { HubSettings, Overview, ResourceSnapshot, TaskCardState } from '@relaydock/protocol'
import { Link } from 'react-router'
import { HistoryList } from './History'
import { Restore, VisibilityControls } from './Visibility'
import { api } from './feed'
import { Panel, ProviderIcon, providerNames, useCommand } from './shared'

export function Quotas({ overview }: { overview: Overview }) {
  const quotas = Object.values(overview.resources.providerQuotas)
  if (!quotas.length) return <p className="empty">No CLI usage available.</p>
  return <div className="quota-grid">
    {quotas.map(({ executor, usedTokens, reported }) => {
      const tasks = overview.tasks.filter(task => task.executor === executor && reportedTokens(task.metrics) !== undefined)
      return <Panel key={executor}>
        <h2 className="row gap-2"><ProviderIcon provider={executor}/>{providerNames[executor]} CLI</h2>
        {reported ? <>
          <p className="mt-5 mb-2">{usedTokens.toLocaleString()} tokens reported</p>
          <small>Reported input and output including archived tasks.</small>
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
  return <>
    <form className="settings" onSubmit={event => {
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
    <VisibilityControls>
      <ArchivedTasks revision={resources.visibilityRevision}/>
      {api.historyEnabled() && <HistoryList revision={resources.visibilityRevision} hidden/>}
    </VisibilityControls>
  </>
}

function ArchivedTasks({ revision }: { revision?: string }) {
  const [items, setItems] = useState<TaskCardState[]>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    failed(false)
    void api.archived(controller.signal).then(setItems, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [revision])
  return <Panel className="archive">
    <h2>已归档任务</h2>
    {error ? <p role="alert">无法读取归档</p> : !items?.length ? <small>{items ? '暂无归档' : '正在读取…'}</small> :
      items.map(item => <div className="restore-row" key={item.id}>
        <Link to={'/tasks/' + item.id}>{item.title}</Link><Restore scope="tasks" id={item.id}/>
      </div>)}
  </Panel>
}
