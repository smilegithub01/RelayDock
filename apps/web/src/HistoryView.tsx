import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { HistoryDetail, Overview } from '@relaydock/protocol'
import { Detail } from './Detail'
import { api, type Connection } from './feed'

export default function HistoryView({ id, overview, connection }: { id: string; overview: Overview; connection: Connection }) {
  const [archive, setArchive] = useState<HistoryDetail>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api.transcript(id, controller.signal).then(setArchive, () => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [id])
  if (!archive) return <p className="empty">{error ? '会话不可用' : '正在加载…'} <Link to="/">返回总览</Link></p>
  const { detail } = archive
  return <Detail task={detail.task} detail={detail} archive={archive} tasks={overview.tasks}
    now={overview.resources.ts} connection={connection}
    readOnly={overview.resources.mode !== 'real' || !overview.resources.enabled[detail.task.provider]}/>
}
