import type { TaskBrief, TaskDetail } from '@relaydock/protocol'

const promptLimit = 2000
const titleLimit = 180
const filesLimit = 520
const replyLimit = 820
const instructionLimit = 520

function bounded(value: string, limit: number) {
  const chars = Array.from(value)
  if (chars.length <= limit) return value
  const marker = '…（已截断）'
  return chars.slice(0, Math.max(0, limit - Array.from(marker).length)).join('') + marker
}

function safePath(value: string) {
  // Changed files are normally relative to the workspace. Keep only a leaf when
  // an adapter reports an absolute path so a private workspace path is not copied.
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(value)) return value.split(/[\\/]/).at(-1) || '[private path]'
  return value
}

function sanitize(value: string, redact: (text: string) => string) {
  return redact(value)
    .replace(/(^|\s)\/(?:home|Users|private|srv|tmp|var|opt)\/[^\s]*/g, '$1[private path]')
    .replace(/(^|\s)[A-Za-z]:[\\/][^\s]*/g, '$1[private path]')
}

function finalBound(value: string) {
  if (value.length <= promptLimit) return value
  const marker = '…（已截断）'
  const available = promptLimit - marker.length
  let units = 0
  let prefix = ''
  for (const char of value) {
    if (units + char.length > available) break
    prefix += char
    units += char.length
  }
  return prefix + marker
}

/** Build the only prompt used by the handoff endpoint from the stored brief. */
export function buildHandoffPrompt(
  detail: TaskDetail,
  brief: TaskBrief,
  instruction: string | undefined,
  redact: (text: string) => string
) {
  const title = bounded(sanitize(detail.task.title, redact), titleLimit)
  const files = brief.changedFilePaths.length
    ? brief.changedFilePaths.map(safePath).join(', ') + (brief.changedFilePathsTruncated ? ' …（已截断）' : '')
    : '暂无记录'
  const reply = brief.lastReplyExcerpt
    ? bounded(sanitize(brief.lastReplyExcerpt, redact), replyLimit) + (brief.lastReplyExcerptTruncated ? ' …（已截断）' : '')
    : '暂无记录'
  const parts = [
    'RelayDock 交接续跑',
    '父任务 brief 摘录（确定性快照）',
    `标题：${title}`,
    `状态：${brief.status}`,
    `已观察轮数：${brief.observedTurns}`,
    `改动文件：${bounded(files, filesLimit)}`,
    `最后回复摘录：${reply}`,
  ]
  if (instruction) parts.push(`追加指令：${bounded(sanitize(instruction, redact), instructionLimit)}`)
  return finalBound(parts.join('\n'))
}
