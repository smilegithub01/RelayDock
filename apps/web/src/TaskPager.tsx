import { ChevronLeft, ChevronRight } from 'lucide-react'

export const taskPageSize = 12

export function taskPage(total: number, requested: number) {
  const pages = Math.max(1, Math.ceil(total / taskPageSize))
  const page = Number.isSafeInteger(requested) ? Math.min(pages, Math.max(1, requested)) : 1
  const start = (page - 1) * taskPageSize
  return { page, pages, start, end: start + taskPageSize }
}

export function TaskPager({ range, onChange }: {
  range: ReturnType<typeof taskPage>; onChange: (page: number) => void
}) {
  const { page, pages } = range
  if (pages === 1) return null
  return <div className="task-pager row gap-2" role="group" aria-label="任务分页">
    <button aria-label="上一页任务" disabled={page === 1} onClick={() => onChange(page - 1)}>
      <ChevronLeft size={16}/>
    </button>
    <span aria-live="polite">{page} / {pages}</span>
    <button aria-label="下一页任务" disabled={page === pages} onClick={() => onChange(page + 1)}>
      <ChevronRight size={16}/>
    </button>
  </div>
}
