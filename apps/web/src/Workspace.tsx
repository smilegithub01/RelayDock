import { LanguageSelect, useI18n } from './i18n'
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
  const { t } = useI18n()
  const [draft, setDraft] = useState<HubSettings>()
  const config = draft ?? { enabled: resources.enabled, maxSlots: resources.global.maxSlots }
  const { run, message, busy } = useCommand()
  return <>
    <Panel className="mb-4 row justify-between gap-3 flex-wrap">
      <div><h2>{t('language')}</h2><p className="muted mt-2">{t('languageHint')}</p></div>
      <LanguageSelect/>
    </Panel>
    {!standalone && <PushSettings/>}
    <form className="settings" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        await api.configure(config)
        setDraft(undefined)
        return 'saved'
      })
    }}>
      <Panel>
        <h2>{t('executor')}</h2>
        <p className="muted mt-2 mb-5">{resources.mode === 'real'
          ? t('cliHint')
          : t('demoHint')} {t('disableHint')}</p>
        {providers.filter(key => Object.hasOwn(resources.enabled, key)).map(key => <label key={key} className="row gap-3 switch">
          <ProviderIcon provider={key}/>{providerNames[key]}
          <small>{resources.mode === 'real' ? 'CLI' : t('demo')}</small>
          <input type="checkbox" role="switch" className="ml-auto" checked={config.enabled[key]}
            onChange={e => setDraft({ ...config, enabled: { ...config.enabled, [key]: e.target.checked } })}/>
        </label>)}
      </Panel>
      <Panel>
        <h2>{t('limit')}</h2>
        <label>{t('slots')}
          <input className="field" type="number" min={1} max={32} required value={config.maxSlots || ''}
            onChange={e => setDraft({ ...config, maxSlots: Number(e.target.value) })}/>
        </label>
        <p className="muted my-4">{t('resetHint')}</p>
        <button className="primary" disabled={busy || !draft}>{t('save')}</button>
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
  const { t, titleOf } = useI18n()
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
    <h2>{t('archivedTasks')}</h2>
    {error ? <p role="alert">{t('archiveError')}</p> : !items?.length ? <small>{items ? t('emptyArchive') : t('reading')}</small> :
      items.map(item => <div className="restore-row" key={item.id}>
        <Link to={'/tasks/' + item.id}>{titleOf(item)}</Link><Restore scope="tasks" id={item.id}/>
      </div>)}
  </Panel>
}
