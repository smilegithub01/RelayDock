import { eventNames, logLimit, updateDetail } from '@relaydock/protocol'
import type {
  ActionInput, AgentEvent, DispatchInput, HubSettings, LogSnapshot, Overview,
  SteerInput, TaskCardState, TaskDetail, HistoryPage, HistoryDetail, ResumeInput, VisibilityInput, VisibilityResult
} from '@relaydock/protocol'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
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
  const headers = new Headers(options?.headers)
  const token = accessToken()
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const response = await fetch('/api/' + path, { ...options, headers })
  if (!response.ok) {
    if (response.status === 401 && !options?.signal?.aborted && token === accessToken()) {
      saveAccessToken('')
      accessRequired.dispatchEvent(new Event('unauthorized'))
    }
    const body = await response.json().catch(() => ({}))
    throw new ApiError(body.error || response.statusText, response.status)
  }
  return response.json()
}

function post<T>(path: string, data: DispatchInput | ActionInput | SteerInput | HubSettings | ResumeInput | VisibilityInput) {
  return request<T>(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  })
}

export const api = {
  visibility: (input: VisibilityInput) => post<VisibilityResult>('visibility', input),
  archived: (signal: AbortSignal) => request<TaskCardState[]>('tasks?archived=1', { signal }),
  historyEnabled: () => Boolean(accessToken()),
  history: (params: URLSearchParams, signal: AbortSignal) => request<HistoryPage>('history?' + params, { signal }),
  transcript: (id: string, signal: AbortSignal) => request<HistoryDetail>('history/' + encodeURIComponent(id), { signal }),
  resume: (id: string, input: ResumeInput) => post<TaskCardState>('history/' + encodeURIComponent(id) + '/resume', input),
  dispatch: (input: DispatchInput) => post<TaskCardState>('tasks/dispatch', input),
  act: (id: string, input: ActionInput) => post<TaskCardState>(`tasks/${id}/action`, input),
  steer: (id: string, input: SteerInput) => post<TaskCardState>(`tasks/${id}/steer`, input),
  configure: (input: HubSettings) => post<Overview>('settings', input),
}

export type Connection = 'Connecting' | 'Live' | 'Reconnecting' | 'Offline'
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
  for (const event of events) {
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

// Keep a single EventSource per route. Only request the full detail/log window when needed.
export function connect(scope: string, publish: (feed: Feed) => void, status: (state: Connection) => void) {
  const controller = new AbortController()
  const { signal } = controller
  let source: EventSource | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function close() {
    source?.close()
    clearTimeout(retry)
    clearTimeout(timer)
    timer = undefined
  }

  async function bootstrap() {
    close()
    status('Connecting')
    try {
      const overview = await request<Overview>('overview', { signal })
      let feed: Feed = { overview }
      if (scope === 'logs') feed.globalLogs = await request<LogSnapshot>('logs', { signal })
      if (scope.startsWith('tasks/')) {
        try { feed.detail = await request<TaskDetail>(scope, { signal }) }
        catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err
          feed.missing = decodeURIComponent(scope.slice(6))
        }
      }
      if (signal.aborted) return
      publish(feed)
      const query = new URLSearchParams({ since: overview.cursor })
      const token = accessToken()
      if (token) query.set('token', token)
      const stream = new EventSource('/api/events/stream?' + query)
      source = stream
      stream.onopen = () => status('Live')
      stream.onerror = () => {
        status('Reconnecting')
        if (stream.readyState === EventSource.CLOSED) retry = setTimeout(bootstrap, 2000)
      }
      stream.addEventListener('reset', bootstrap)
      const pending: AgentEvent[] = []
      const receive = (message: MessageEvent<string>) => {
        pending.push(JSON.parse(message.data))
        timer ??= setTimeout(() => {
          timer = undefined
          feed = mergeBatch(feed, pending.splice(0))
          publish(feed)
        }, batchMs)
      }
      for (const name of eventNames) stream.addEventListener(name, receive)
    } catch (error) {
      if (!signal.aborted && !(error instanceof ApiError && error.status === 401)) {
        status('Offline')
        retry = setTimeout(bootstrap, 2000)
      }
    }
  }
  void bootstrap()
  return () => { controller.abort(); close() }
}
