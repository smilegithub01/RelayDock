import type { TaskCardState } from '@relaydock/protocol'

// Only translate known MockAdapter labels. Never change a task's stored data,
// user-entered title, raw log line, prompt, reply, or diff.
const seedTitles = new Map([
  ['重构认证中间件', 'Refactor auth middleware'],
  ['生成 API 参考文档', 'Generate API reference'],
  ['构建生产版本', 'Build for production'],
  ['审查支付流程', 'Review payment flow'],
  ['索引工作区文件', 'Index workspace files'],
  ['审计项目依赖', 'Audit dependencies']
])

const demoLabels = new Map([
  ['读取任务卡', 'Read job card'], ['核对差异', 'Check diff'], ['检查证据', 'Check evidence'], ['输出裁决', 'Issue verdict'],
  ['检查工作区', 'Inspect workspace'], ['应用变更', 'Apply changes'],
  ['运行检查', 'Run checks'], ['申请审批', 'Request approval'], ['发布产物', 'Publish artifacts'],
  ['解析导入项', 'Resolve imports'], ['更新实现', 'Update implementation'],
  ['检查类型', 'Check types'], ['运行单元测试', 'Run unit tests'],
  ['读取 API 定义', 'Read API definitions'], ['编写示例', 'Write examples'],
  ['生成参考文档', 'Generate reference'], ['检查链接', 'Check links'],
  ['编译模块', 'Compile modules'], ['打包资源', 'Bundle assets'],
  ['优化分块', 'Optimize chunks'], ['检查构建产物大小', 'Check bundle size'],
  ['读取变更', 'Read changes'], ['审查边界条件', 'Review edge cases'],
  ['检查覆盖率', 'Check coverage'], ['准备报告', 'Prepare report'],
  ['收集依赖', 'Collect dependencies'], ['检查版本', 'Check versions'],
  ['检查许可证', 'Check licenses'], ['汇总结果', 'Summarize results'],
  ['规划变更', 'Plan changes'], ['处理文件', 'Process files'], ['验证输出', 'Verify output'],
  ['等待审批', 'Awaiting approval'], ['所有检查均已通过', 'All checks passed'],
  ['工作区已加载', 'Workspace loaded'], ['排队中', 'Queued'], ['已暂停', 'Paused'],
  ['已继续', 'Resumed'], ['已排队等待继续', 'Queued to resume'], ['用户已接受', 'Approved'],
  ['用户已停止任务', 'Stopped by user'], ['审批已拒绝', 'Rejected'],
  ['追加指令', 'Follow-up'], ['已取消追问', 'Follow-up canceled']
])

const checks = new Map([
  ['有效', 'Valid'], ['需要 Git 提交哈希', 'Git commit hash required'],
  ['需要测试命令', 'Test command required'], ['测试总数必须为正整数', 'Expected a positive integer'],
  ['通过数必须等于测试总数', 'Passed count must equal total'], ['测试全部通过', 'All tests passed'],
  ['需要非空的文件路径列表', 'Expected a nonempty list of paths'],
  ['仅纯后端或文档变更可跳过截图', 'Only backend or docs changes can skip screenshots'],
  ['需要截图列表，空列表须说明原因', 'Provide a screenshot list and explain an empty list'],
  ['已说明跳过原因', 'Skip explained'], ['已提供截图引用', 'Screenshot references provided'],
  ['需要 HTTP 2xx 状态码', 'Expected HTTP 2xx'], ['需要带时区的 ISO 时间戳', 'Expected an ISO timestamp with time zone'],
  ['需要非空的跳过原因', 'Explain why this was skipped'],
  ['已到终态', 'Task finished'], ['有最终回复', 'Final reply present'],
  ['已上报用量', 'Usage reported'], ['无工具错误', 'No tool errors'],
  ['已捕获净变更', 'Net changes captured'], ['未被服务中断', 'No service interruption'],
  ['未检测到卡住', 'No stall detected'], ['未发现文本冲突', 'No text conflicts detected'],
  ['按已保存的提示和回复估算，每 4 个 ASCII 字符或 1 个非 ASCII 字符计为 1 个 Token，合计向上取整。仅供参考，不用于计费。',
    'Saved prompts and replies count as one token per four ASCII characters or one non-ASCII character, rounded up in total. Estimates are for reference only.']
])

export function serverLabels(english: boolean) {
  function titleOf(task: TaskCardState) {
    if (!english || task.executor !== 'mock' || !/^t_10[1-6]$/.test(task.id)) return task.title
    return seedTitles.get(task.title) ?? task.title
  }
  function summaryOf(task: TaskCardState) {
    const line = task.recentLogs.at(-1)
    if (!line || !english || task.executor !== 'mock') return line
    const end = line.indexOf(' · ')
    if (end < 0) return demoLabels.get(line) ?? line
    const label = line.slice(0, end)
    return (demoLabels.get(label) ?? label) + line.slice(end)
  }
  function stepOf(task: TaskCardState) {
    const step = task.stepLabel ?? ''
    return english && task.executor === 'mock' ? demoLabels.get(step) ?? step : step
  }
  return { titleOf, summaryOf, stepOf, checkLabel: (text: string) => english ? checks.get(text) ?? text : text }
}
