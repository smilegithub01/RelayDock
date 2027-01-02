/// <reference types="vite/client" />
import { eventNames, isEventCursor, logLimit, updateDetail } from '@relaydock/protocol'
import type {
  ActionInput, AgentEvent, AgentProvider, DispatchInput, EventPage, ExecutorHealth, HandoffInput, HubSettings, LogSnapshot, ModelCatalog, Overview,
  PushConfig, PushDevice, PushRegistration, PushStatus, SteerInput, TaskBrief, TaskCommandResult, TaskCardState, TaskDetail, TaskReport, HistoryPage, HistoryDetail, ResumeInput, VisibilityInput, VisibilityResult, SearchResponse, WorktreeInput
} from '@relaydock/protocol'

export const standalone = import.meta.env?.MODE === 'static-demo'
const demo = standalone ? (await import('./staticDemo')).createStaticDemo() : undefined

// Keep server diagnostics available for recovery without matching translated copy.
const requestMessages = new Map([
  ['Access token required', '请输入访问令牌'],
  ['Remove the access token from the instruction', '请从指令中移除访问令牌'],
  ['Enter 1–2000 characters', '请输入 1 到 2000 个字符'],
  ['Merged prompt exceeds 2000 characters', '合并后的指令超过 2000 个字符'],
  ['Instruction is no longer queued', '该指令已不在队列中'],
  ['Provider is disabled', '执行器已停用'],
  ['CLI is disabled', 'CLI 已停用'],
  ['Task not found', '找不到任务'],
  ['Conversation unavailable', '会话不可用'],
  ['Action unavailable in this state', '当前状态下无法执行此操作'],
  ['Session expired. Start a new task with summary.', '会话已过期，请使用摘要新建任务。'],
  ['Workspace missing. Start fresh in a new task.', '工作目录不存在，请新建任务。'],
  ['Workspace missing. Choose an existing absolute directory.', '工作目录不存在，请指定已有目录的绝对路径。'],
  ['cwd must be an existing absolute directory', '请指定已有目录的绝对路径'],
  ['worktree requires a Git working directory with a commit', '请选择至少包含一次提交的 Git 工作目录'],
  ['Worktree path contains sensitive information', '工作树路径包含敏感信息'],
  ['Git worktree creation failed. Check repository locks, branch and path.', '无法创建工作树，请检查仓库锁、分支和路径。'],
  ['Worktree operation in progress', '正在操作工作树，请稍后重试'],
  ['Worktree removed', '工作树已清理'],
  ['Worktree identity changed', '工作树已发生变化，请重新检查'],
  ['Worktree action unavailable. Check the completed worktree first.', '请先检查已完成任务的工作树'],
  ['Another task is using this worktree', '其他任务正在使用此工作树'],
  ['Executor still active', '执行器仍在运行'],
  ['Uncommitted files found. Worktree retained.', '发现未提交的文件，已保留工作树。'],
  ['Unable to remove worktree. Check its path and Git status.', '无法移除工作树，请检查路径和 Git 状态。'],
  ['Internal error', '服务内部错误，请稍后重试']
])

export class ApiError extends Error {
  constructor(readonly reason: string, readonly status: number) {
    super(requestMessages.get(reason) ?? (reason || '请求失败 · HTTP ' + status))
  }
}

export const accessRequired = new EventTarget()
const storageKey = 'relaydock.access'
let sessionToken = ''

export function saveAccessToken(value: string) {
  sessionToken = value
  try {
    if (value) window.localStorage.setItem(storageKey, value)
    else window.localStorage.removeItem(storageKey)
  } catch { /* Private browsing may only allow an in-memory session. */ }
}

function accessToken() {
  try { return window.localStorage.getItem(storageKey) ?? '' }
  catch { return sessionToken }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  if (standalone) throw new Error('浏览器演示模式下不可用')
  const headers = new Headers(options?.headers)
  const token = accessToken()
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const response = await fetch('/api/' + path, { ...options, headers }).catch((error: unknown) => {
    if (error instanceof TypeError) throw new Error('无法连接服务，请检查网络后重试。', { cause: error })
    throw error
  })
  if (!response.ok) {
    if (response.status === 401 && !options?.signal?.aborted && token === accessToken()) {
      saveAccessToken('')
      accessRequired.dispatchEvent(new Event('unauthorized'))
    }
    const body = await response.json().catch(() => ({}))
    throw new ApiError(body.error ?? '', response.status)
  }
  return response.json()
}

function post<T>(path: string, data: DispatchInput | ActionInput | HandoffInput | SteerInput | HubSettings | ResumeInput | VisibilityInput | WorktreeInput | PushDevice) {
  return request<T>(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  })
}

// One instance per composer or card. Retain the key after a lost response, but
// never reuse it for a changed draft or an independent control.
function httpCommands() {
  let last: { body: string; key: string; until: number } | undefined
  async function send(path: string, input: DispatchInput | HandoffInput | SteerInput | ResumeInput) {
    const body = JSON.stringify([path, input])
    if (!last || last.body !== body || Date.now() >= last.until) {
      // getRandomValues is also available on LAN origins without HTTPS.
      const key = input.idempotencyKey ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('')
      last = { body, key, until: Infinity }
    }
    const attempt = last
    const result = await post<TaskCommandResult>(path, { ...input, idempotencyKey: attempt.key })
    // Cover a second click on Rerun even when the first response was very fast.
    attempt.until = Date.now() + (path === 'tasks/dispatch' ? 500 : 0)
    return result
  }
  return {
    resume: (id: string, input: ResumeInput) => send('history/' + encodeURIComponent(id) + '/resume', input),
    dispatch: (input: DispatchInput) => send('tasks/dispatch', { ...input, source: 'window' }),
    handoff: (id: string, input: HandoffInput) => send(`tasks/${encodeURIComponent(id)}/handoff`, input),
    steer: (id: string, input: SteerInput) => send(`tasks/${id}/steer`, input)
  }
}

export function taskCommands(): ReturnType<typeof httpCommands> {
  return { ...httpCommands(), ...demo?.commands }
}

const httpApi = {
  ...taskCommands(),
  detail: (id: string) => request<TaskDetail>('tasks/' + encodeURIComponent(id)),
  pushConfig: (signal: AbortSignal) => request<PushConfig>('push/config', { signal }),
  pushStatus: (endpoint: string) => post<PushStatus>('push/status', { endpoint }),
  subscribe: (input: PushRegistration) => post<PushStatus>('push/subscribe', input),
  unsubscribe: (endpoint: string) => post<PushStatus>('push/unsubscribe', { endpoint }),
  testPush: (endpoint: string) => post<PushStatus>('push/test', { endpoint }),
  health: (signal: AbortSignal) => request<ExecutorHealth[]>('executors/health', { signal }),
  models: (provider: AgentProvider, signal: AbortSignal) =>
    request<ModelCatalog>('models?provider=' + encodeURIComponent(provider), { signal }),
  visibility: (input: VisibilityInput) => post<VisibilityResult>('visibility', input),
  archived: (signal: AbortSignal) => request<TaskCardState[]>('tasks?archived=1', { signal }),
  historyEnabled: () => !standalone && Boolean(accessToken()),
  history: (params: URLSearchParams, signal: AbortSignal) => request<HistoryPage>('history?' + params, { signal }),
  search: (query: string, signal: AbortSignal) => request<SearchResponse>('search?q=' + encodeURIComponent(query) + '&limit=20', { signal }),
  transcript: (id: string, signal: AbortSignal) => request<HistoryDetail>('history/' + encodeURIComponent(id), { signal }),
  worktree: (id: string, input: WorktreeInput) => post<TaskCardState>(`tasks/${id}/worktree`, input),
  act: (id: string, input: ActionInput) => post<TaskCardState>(`tasks/${id}/action`, input),
  async report(id: string, signal: AbortSignal) {
    const report = await request<TaskReport>(`tasks/${id}/report`, { signal })
    // A previously deployed hub can return 200 without the evidence fields.
    const evidence = report?.evidence
    if (!Array.isArray(report?.checks) || !Array.isArray(evidence?.files) ||
        !evidence.totals || !evidence.tools || !evidence.steps) throw new Error('缺少验收证据')
    return report
  },
  async brief(id: string, signal: AbortSignal) {
    const brief = await request<TaskBrief>(`tasks/${id}/brief`, { signal })
    if (!brief?.contextEstimate) throw new Error('缺少上下文估算')
    return brief
  },
  configure: (input: HubSettings) => post<Overview>('settings', input),
}

export const api: typeof httpApi = { ...httpApi, ...demo?.api }

export type Connection = 'Connecting' | 'Live' | 'Polling' | 'Reconnecting' | 'Offline'
const connectionNames: Record<Connection, string> = {
  Connecting: '连接中', Live: '在线', Polling: '轮询中', Reconnecting: '重新连接中', Offline: '离线'
}
export function connectionLabel(connection: Connection) {
  return connectionNames[connection]
}
export interface Feed {
  overview: Overview
  missing?: string
  detail?: TaskDetail
  globalLogs?: LogSnapshot
}

function sequence(cursor: string) { return Number(cursor.split(':')[1]) }

export function mergeBatch(feed: Feed, events: AgentEvent[]): Feed {
  let { detail, globalLogs } = feed
  let { tasks, resources, cursor } = feed.overview
  const cards = new Map(tasks.map(task => [task.id, task]))
  const logs = []
  // Commit only a contiguous prefix. A replay may overlap this batch or the
  // on-demand snapshot, and a later event cannot stand in for a missing one.
  for (const event of events.toSorted((a, b) => sequence(a.id) - sequence(b.id))) {
    if (sequence(event.id) <= sequence(cursor)) continue
    if (sequence(event.id) !== sequence(cursor) + 1) break
    cursor = event.id
    if (event.type === 'task.state') {
      const task = event.payload
      if (!cards.has(task.id)) tasks = [task, ...tasks]
      cards.set(task.id, task)
    } else if (event.type === 'metrics.snapshot') {
      resources = event.payload
      for (const [id, metrics] of Object.entries(resources.taskMetrics)) {
        const task = cards.get(id)
        if (task) cards.set(id, { ...task, metrics })
      }
    }
    // The on-demand snapshot may already include events newer than the overview.
    if (detail && sequence(event.id) > sequence(detail.cursor)) detail = updateDetail(detail, event)
    if (globalLogs && event.type === 'task.log' && sequence(event.id) > sequence(globalLogs.cursor)) logs.push(event)
  }
  if (globalLogs && logs.length) globalLogs = { cursor, logs: [...globalLogs.logs, ...logs].slice(-logLimit) }
  if (detail && sequence(cursor) > sequence(detail.cursor)) detail = { ...detail, cursor }
  return { missing: feed.missing, overview: { tasks: tasks.map(task => cards.get(task.id)!).filter(task => !task.archived), resources, cursor }, detail, globalLogs }
}

export const batchMs = 160
// Both hub modes publish metrics once a second, even when no task is active.
export const silenceMs = 5000
export const pollMs = 4000

function cursorParts(cursor: string) {
  const [epoch, suffix] = cursor.split(':')
  const sequenceNumber = Number(suffix)
  return { epoch, sequence: Number.isSafeInteger(sequenceNumber) ? sequenceNumber : -1 }
}

function cursorAfter(candidate: string, current: string) {
  const next = cursorParts(candidate)
  const previous = cursorParts(current)
  return next.epoch !== undefined && (next.epoch !== previous.epoch || next.sequence > previous.sequence)
}

/** Merge a REST snapshot without regressing state received from the stream. */
export function mergeSnapshot(feed: Feed, snapshot: Feed): Feed {
  if (cursorParts(snapshot.overview.cursor).epoch !== cursorParts(feed.overview.cursor).epoch) return snapshot
  const overview = cursorAfter(snapshot.overview.cursor, feed.overview.cursor) ? snapshot.overview : feed.overview
  const detail = snapshot.detail && (!feed.detail || cursorAfter(snapshot.detail.cursor, feed.detail.cursor))
    ? snapshot.detail : feed.detail
  const globalLogs = snapshot.globalLogs && (!feed.globalLogs || cursorAfter(snapshot.globalLogs.cursor, feed.globalLogs.cursor))
    ? snapshot.globalLogs : feed.globalLogs
  if (overview === feed.overview && detail === feed.detail && globalLogs === feed.globalLogs &&
      snapshot.missing === feed.missing) return feed
  return {
    missing: snapshot.missing,
    overview,
    detail,
    globalLogs,
  }
}

// The page cursor is the hub head. Only the last contiguous event is safe to acknowledge.
function mergePage(feed: Feed, page: EventPage) {
  if (page.reset !== false || !Array.isArray(page.events) || !isEventCursor(page.cursor)) return
  const { epoch, sequence: start } = cursorParts(feed.overview.cursor)
  const head = cursorParts(page.cursor)
  const end = start + page.events.length
  if (head.epoch !== epoch || end > head.sequence || page.truncated !== (end < head.sequence) ||
      (page.truncated && !page.events.length) ||
      page.events.some((event, i) => event.id !== `${epoch}:${start + i + 1}` || !eventNames.includes(event.type))) return
  return page.events.length ? mergeBatch(feed, page.events) : feed
}

// Keep a single EventSource per route. Only request the full detail/log window when needed.
export function connect(scope: string, publish: (feed: Feed) => void, status: (state: Connection) => void) {
  if (demo) {
    status('Live')
    return demo.connect(scope, publish, batchMs)
  }
  const controller = new AbortController()
  const { signal } = controller
  let source: EventSource | undefined
  let current: Feed | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let polling = false
  let pollInFlight = false
  let lastEventAt = 0
  let generation = 0

  function close() {
    generation++
    source?.close()
    source = undefined
    clearTimeout(watchdog)
    clearTimeout(retry)
    clearTimeout(timer)
    clearTimeout(pollTimer)
    timer = undefined
    pollTimer = undefined
    polling = false
  }

  async function snapshot() {
    const overview = await request<Overview>('overview', { signal })
    const feed: Feed = { overview }
    if (scope === 'logs') feed.globalLogs = await request<LogSnapshot>('logs', { signal })
    if (scope.startsWith('tasks/')) {
      try { feed.detail = await request<TaskDetail>(scope, { signal }) }
      catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err
        feed.missing = decodeURIComponent(scope.slice(6))
      }
    }
    return feed
  }

  async function bootstrap() {
    close()
    const run = generation
    current = undefined
    status('Connecting')
    try {
      const feed = await snapshot()
      if (signal.aborted || run !== generation) return
      current = feed
      publish(feed)
      subscribe(feed)
    } catch (error) {
      if (!signal.aborted && run === generation && !(error instanceof ApiError && error.status === 401)) {
        status('Offline')
        retry = setTimeout(bootstrap, 2000)
      }
    }
  }

  function visible() {
    return globalThis.document?.visibilityState !== 'hidden'
  }

  function schedulePoll(delay: number) {
    clearTimeout(pollTimer)
    pollTimer = undefined
    if (!polling || !visible() || signal.aborted) return
    pollTimer = setTimeout(() => { pollTimer = undefined; void poll() }, delay)
  }

  async function poll() {
    if (!polling || pollInFlight || !current || signal.aborted || !visible()) return
    pollInFlight = true
    const before = current
    const run = generation
    const active = () => polling && current === before && run === generation && !signal.aborted
    let delay = pollMs
    try {
      let next: Feed | undefined
      try {
        const page = await request<EventPage>('events?since=' + encodeURIComponent(before.overview.cursor), { signal })
        if (!active()) return
        next = mergePage(before, page)
        if (next && page.truncated) delay = 0
      } catch (error) {
        if (!active() || (error instanceof ApiError && error.status === 401)) return
      }
      if (!next) next = mergeSnapshot(before, await snapshot())
      if (active()) {
        current = next
        if (next !== before) publish(next)
      }
    } catch {
      // Keep the fallback mode active and retry on the next interval. REST may
      // recover before the buffered stream produces another event.
    } finally {
      pollInFlight = false
      schedulePoll(delay)
    }
  }

  function enterPolling(stream: EventSource) {
    if (source !== stream || polling || signal.aborted) return
    polling = true
    status('Polling')
    schedulePoll(0)
  }

  function armWatchdog(stream: EventSource) {
    clearTimeout(watchdog)
    const observedAt = lastEventAt
    watchdog = setTimeout(() => {
      if (source === stream && lastEventAt === observedAt) enterPolling(stream)
    }, silenceMs)
  }

  function leavePolling(stream: EventSource) {
    if (source !== stream || !polling) return
    polling = false
    clearTimeout(pollTimer)
    pollTimer = undefined
    status('Live')
  }

  function resume() {
    if (!current || signal.aborted) return
    close()
    status('Reconnecting')
    subscribe(current)
  }

  function subscribe(initial: Feed) {
    // Explicit reconnects start at the last *published* cursor. Uncommitted
    // events in the old 160 ms buffer will therefore be replayed too.
    const query = new URLSearchParams({ since: initial.overview.cursor })
    const token = accessToken()
    if (token) query.set('token', token)
    const stream = new EventSource('/api/events/stream?' + query)
    source = stream
    const pending: AgentEvent[] = []
    let opened = false
    lastEventAt = Date.now()
    armWatchdog(stream)
    stream.onopen = () => {
      if (source !== stream) return
      opened = true
      if (!polling) status('Live')
    }
    stream.onerror = () => {
      if (source !== stream) return
      if (!polling) status('Reconnecting')
      // Native retries carry Last-Event-ID. A closed stream needs a new
      // EventSource. Recheck access by REST if the handshake itself failed.
      if (stream.readyState === EventSource.CLOSED) {
        close()
        status('Reconnecting')
        retry = setTimeout(opened ? resume : bootstrap, 2000)
      }
    }
    stream.addEventListener('reset', () => { if (source === stream) void bootstrap() })
    const receive = (message: MessageEvent<string>) => {
      if (source !== stream) return
      leavePolling(stream)
      lastEventAt = Date.now()
      armWatchdog(stream)
      pending.push(JSON.parse(message.data))
      timer ??= setTimeout(() => {
        timer = undefined
        const batch = pending.splice(0)
        // Polling may have advanced the feed while the SSE connection was silent.
        const feed = current
        if (!feed || source !== stream) return
        const epoch = feed.overview.cursor.split(':')[0]
        if (batch.some(event => event.id.split(':')[0] !== epoch)) return void bootstrap()
        const next = mergeBatch(feed, batch)
        if (next.overview.cursor !== feed.overview.cursor) {
          current = next
          publish(next)
          armWatchdog(stream)
        }
        if (batch.some(event => sequence(event.id) > sequence(next.overview.cursor))) resume()
      }, batchMs)
    }
    for (const name of eventNames) stream.addEventListener(name, receive)
  }

  function onVisibilityChange() {
    if (!visible()) {
      clearTimeout(pollTimer)
      pollTimer = undefined
      return
    }
    if (polling) schedulePoll(0)
    else resume()
  }
  globalThis.document?.addEventListener('visibilitychange', onVisibilityChange)
  globalThis.window?.addEventListener('online', resume)
  void bootstrap()
  return () => {
    controller.abort()
    close()
    globalThis.document?.removeEventListener('visibilitychange', onVisibilityChange)
    globalThis.window?.removeEventListener('online', resume)
  }
}
