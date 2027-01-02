import type { EvidenceField, EvidenceValidation, TaskVerification, VerifierVerdict } from '@relaydock/protocol'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function timestamp(value: unknown): value is string {
  if (!text(value) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false
  // Date.parse normalizes dates such as February 30.
  const day = value.slice(0, 10)
  return new Date(day).toISOString().startsWith(day)
}

// Only unambiguous backend and documentation batches may omit screenshots.
function canSkipScreenshot(path: string) {
  const file = path.trim().replaceAll('\\', '/')
  if (/(^|\/)(web|ui|frontend|components|pages)\/|\.(?:[jt]sx|vue|svelte|html?|s?css|less)$/i.test(file)) return false
  return /(^|\/)(server|backend|api|packages\/protocol|docs)\/|\.(?:mdx?|rst|txt)$/i.test(file)
}

// Report every field even when a container is missing. Only keep validated,
// known fields so arbitrary request data never enters snapshots or CLI prompts.
export function validateEvidence(input: unknown, captured: string[] = [], redact = (s: string) => s) {
  const { commit, tests, changedFiles, screenshots, tunnelCheck, skipReason } = record(input) ? input : {}
  const { command, passed, total } = record(tests) ? tests : {}
  const { status, checkedAt } = record(tunnelCheck) ? tunnelCheck : {}
  const checks: EvidenceValidation['checks'] = []
  function check(field: EvidenceField, valid: boolean, failure: string, success = '有效') {
    checks.push({ field, passed: valid, reason: valid ? success : failure })
  }
  const safe = (s: unknown): s is string => text(s) && redact(s) === s
  const files = (list: unknown): list is string[] => Array.isArray(list) && list.every(safe)
  const hasCommit = text(commit) && /^(?:[a-f\d]{7,40}|[a-f\d]{64})$/i.test(commit) && safe(commit)
  check('commit', hasCommit, '需要 Git 提交哈希')
  const hasCommand = safe(command)
  check('tests.command', hasCommand, '需要测试命令')
  const hasTotal = typeof total === 'number' && Number.isSafeInteger(total) && total > 0
  check('tests.total', hasTotal, '测试总数必须为正整数')
  const allPassed = hasTotal && typeof passed === 'number' && passed === total
  check('tests.passed', allPassed, '通过数必须等于测试总数', '测试全部通过')
  const hasFiles = files(changedFiles) && changedFiles.length > 0
  check('changedFiles', hasFiles, '需要非空的文件路径列表')
  const canSkip = hasFiles && changedFiles.every(canSkipScreenshot) && captured.every(canSkipScreenshot)
  const hasReason = safe(skipReason)
  const skipShots = Array.isArray(screenshots) && screenshots.length === 0
  const skipTunnel = tunnelCheck === undefined
  const hasScreenshots = files(screenshots) && (!skipShots || (canSkip && hasReason))
  check('screenshots', hasScreenshots, canSkip ? '需要截图列表，空列表须说明原因' : '仅纯后端或文档变更可跳过截图',
    skipShots ? '已说明跳过原因' : '已提供截图引用')
  const hasStatus = typeof status === 'number' && Number.isInteger(status) && status >= 200 && status < 300
  const hasTime = timestamp(checkedAt)
  if (skipTunnel) {
    check('tunnelCheck', hasReason, '需要非空的跳过原因', '已说明跳过原因')
  } else {
    check('tunnelCheck.status', hasStatus, '需要 HTTP 2xx 状态码')
    check('tunnelCheck.checkedAt', hasTime, '需要带时区的 ISO 时间戳')
  }
  if (skipShots || skipTunnel || skipReason !== undefined) {
    check('skipReason', hasReason, '需要非空的跳过原因', '已说明跳过原因')
  }
  const validation = { passed: checks.every(item => item.passed), checks }
  const result: TaskVerification & { validation: EvidenceValidation } = { validation }
  if (validation.passed && hasCommit && hasCommand && hasTotal && allPassed && hasFiles && hasScreenshots) {
    result.evidencePackage = {
      commit, tests: { command, passed, total }, changedFiles, screenshots,
      ...(hasStatus && hasTime && { tunnelCheck: { status, checkedAt } }),
      ...(hasReason && { skipReason })
    }
  }
  return result
}

export function parseVerdict(reply: string, complete: boolean): VerifierVerdict {
  const invalid: VerifierVerdict = { verdict: 'fail', checks: [], issue: 'invalidVerdict' }
  let data: unknown
  try { data = JSON.parse(reply) } catch { return invalid }
  if (!record(data) || (data.verdict !== 'pass' && data.verdict !== 'fail') ||
      !Array.isArray(data.checks) || !data.checks.length) return invalid
  const checks: VerifierVerdict['checks'] = []
  for (const row of data.checks) {
    if (!record(row)) return invalid
    const { check, result, evidence, missing } = row
    if (!text(check) || !text(evidence) || (result !== 'pass' && result !== 'fail') ||
        (result === 'fail' ? !text(missing) : missing !== undefined)) return invalid
    checks.push({ check, result, evidence, ...(text(missing) && { missing }) })
  }
  if (!complete) return { verdict: 'fail', checks, issue: 'incompleteEvidence' }
  if (data.verdict === 'pass' && checks.some(row => row.result !== 'pass')) return { ...invalid, checks }
  return { verdict: data.verdict, checks }
}
