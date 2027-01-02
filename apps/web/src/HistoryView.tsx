import { useI18n } from './i18n'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { HistoryDetail, Overview } from '@relaydock/protocol'
import { Detail } from './Detail'
import { api, type Connection } from './feed'

export default function HistoryView({ id, overview, connection }: { id: string; overview: Overview; connection: Connection }) {
  const { t } = useI18n()
  const [archive, setArchive] = useState<HistoryDetail>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api.transcript(id, controller.signal).then(setArchive, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [id])
  if (!archive) return <p className="empty">{error ? t('noConversation') : t('loading')} <Link to="/">{t('backToOverview')}</Link></p>
  const { detail } = archive
  return <Detail task={detail.task} detail={detail} archive={archive} tasks={overview.tasks}
    now={overview.resources.ts} connection={connection}
    readOnly={overview.resources.mode !== 'real' || !overview.resources.enabled[detail.task.provider]}/>
}
