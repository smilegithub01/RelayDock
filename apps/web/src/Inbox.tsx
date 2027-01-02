import { useI18n } from './i18n'
import { ArrowUpRight, Inbox as InboxIcon } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import type { Overview } from '@relaydock/protocol'
import { ApprovalCard } from './ApprovalCard'
import { inboxItems, inboxKindLabels, relativeTime, type InboxItem } from './inbox'
import { ProviderIcon, providerNames } from './shared'

function ItemMeta({ item, now }: { item: InboxItem; now: string }) {
  const { t, fmt, titleOf } = useI18n()
  const { task, kind } = item
  return <div className="inbox-meta">
    <span className={'inbox-kind inbox-kind-' + kind}>{t(inboxKindLabels[kind])}</span>
    <span className="inbox-title" title={titleOf(task)}>{titleOf(task)}</span>
    <span className="inbox-provider"><ProviderIcon provider={task.provider}/>{providerNames[task.provider]}</span>
    <time dateTime={task.updatedAt} title={fmt.dateTime(task.updatedAt)}>{relativeTime(task.updatedAt, now)}</time>
  </div>
}

function InboxRow({ item, now }: { item: InboxItem; now: string }) {
  const navigate = useNavigate()
  const path = '/tasks/' + item.task.id
  if (item.kind !== 'needs_review') return <Link className="inbox-row panel" data-inbox-kind={item.kind} to={path}>
    <ItemMeta item={item} now={now}/><ArrowUpRight size={16} className="inbox-arrow" aria-hidden="true"/>
  </Link>
  return <article className="inbox-row panel" data-inbox-kind={item.kind}>
    <ItemMeta item={item} now={now}/>
    <ApprovalCard task={item.task} inspect={() => navigate(path + '?tab=diff')}/>
  </article>
}

export function Inbox({ overview }: { overview: Overview }) {
  const { t } = useI18n()
  const items = inboxItems(overview.tasks)
  return <section className="inbox-page" aria-label={t('pendingTasks')}>
    <p className="inbox-intro">{t('inboxHint')}</p>
    {items.length ? <div className="inbox-list">
      {items.map(item => <InboxRow key={item.task.id} item={item} now={overview.resources.ts}/>) }
    </div> : <div className="panel inbox-empty">
      <InboxIcon size={26} aria-hidden="true"/>
      <strong>{t('emptyInbox')}</strong>
      <span>{t('emptyInboxHint')}</span>
    </div>}
  </section>
}

