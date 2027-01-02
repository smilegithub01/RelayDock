import { useEffect, useState } from 'react'
import { providers } from '@relaydock/protocol'
import type { HubSettings, ResourceSnapshot, TaskCardState } from '@relaydock/protocol'
import { Link } from 'react-router'
import { HistoryList } from './History'
import { PushSettings } from './PushSettings'
import { Restore, VisibilityControls } from './Visibility'
import { api, standalone } from './feed'
import { Panel, ProviderIcon, providerNames, useCommand } from './shared'

export function Settings({ resources }: { resources: ResourceSnapshot }) {
  const [draft, setDraft] = useState<HubSettings>()
  const config = draft ?? { enabled: resources.enabled, maxSlots: resources.global.maxSlots }
  const { run, message, busy } = useCommand()
  return <>
    {!standalone && <PushSettings/>}
    <form className="settings" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        await api.configure(config)
        setDraft(undefined)
        return '已保存本次会话的设置'
      })
    }}>
      <Panel>
        <h2>执行器</h2>
        <p className="muted mt-2 mb-5">{resources.mode === 'real'
          ? 'CLI 执行器可使用服务端账户的权限运行本地命令。'
          : '演示模式会模拟所有执行器。'}停用执行器会阻止新任务，已在运行的任务可继续执行。</p>
        {providers.filter(key => Object.hasOwn(resources.enabled, key)).map(key => <label key={key} className="row gap-3 switch">
          <ProviderIcon provider={key}/>{providerNames[key]}
          <small>{resources.mode === 'real' ? 'CLI' : '演示'}</small>
          <input type="checkbox" role="switch" className="ml-auto" checked={config.enabled[key]}
            onChange={e => setDraft({ ...config, enabled: { ...config.enabled, [key]: e.target.checked } })}/>
        </label>)}
      </Panel>
      <Panel>
        <h2>并发限制</h2>
        <label>并发槽位
          <input className="field" type="number" min={1} max={32} required value={config.maxSlots || ''}
            onChange={e => setDraft({ ...config, maxSlots: Number(e.target.value) })}/>
        </label>
        <p className="muted my-4">重启服务后，并发限制和执行器开关会重置。</p>
        <button className="primary" disabled={busy || !draft}>保存更改</button>
        {message && <p className="feedback mt-3" role="status">{message}</p>}
      </Panel>
    </form>
    {!standalone && <VisibilityControls>
      <ArchivedTasks revision={resources.visibilityRevision}/>
      {api.historyEnabled() && <HistoryList revision={resources.visibilityRevision} hidden/>}
    </VisibilityControls>}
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
