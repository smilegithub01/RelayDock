import { useEffect, useMemo, useState } from 'react'
import type { AgentProvider, ModelCatalog } from '@relaydock/protocol'
import { api } from './feed'

export function useDispatchModel(provider?: AgentProvider) {
  const key = 'relaydock.model.' + provider
  const saved = useMemo(() => {
    try { return window.localStorage.getItem(key) ?? '' }
    catch { return '' }
  }, [key])
  const [catalog, setCatalog] = useState<ModelCatalog>()
  const [choices, setChoices] = useState<Partial<Record<AgentProvider, string>>>({})
  useEffect(() => {
    if (!provider) return
    const controller = new AbortController()
    const { signal } = controller
    void api.models(provider, signal).then(result => {
      if (!signal.aborted) setCatalog(result)
    }).catch(() => {
      if (!signal.aborted) setCatalog({ provider, models: [], source: 'default' })
    })
    return () => controller.abort()
  }, [provider])

  // A late response or a removed option must never select a different executor's model.
  const current = catalog?.provider === provider ? catalog : undefined
  const models = current?.models ?? []
  const selected = provider ? choices[provider] ?? saved : ''
  function select(value: string) {
    if (!provider) return
    setChoices(prev => ({ ...prev, [provider]: value }))
    try {
      if (value) window.localStorage.setItem(key, value)
      else window.localStorage.removeItem(key)
    } catch { /* The selection still works with storage disabled. */ }
  }
  return {
    models, select, defaultModel: current?.defaultModel, model: models.includes(selected) ? selected : '',
    loading: !current, restoring: !current && !!selected
  }
}
