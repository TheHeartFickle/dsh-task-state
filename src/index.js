// DSH 插件：按当前可见的任务工具注入任务清单规则与未完成任务状态，不修改已有消息。
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import Schema from '@deepseek-ai/schemastery'
import { buildReminder, formatTimelineState, formatTodoState, stateBlock } from './render.js'

export const name = 'task-state'
export const inject = ['tools', 'sessionProjections']

export const Config = Schema.object({
  injectOnStart: Schema.boolean()
    .default(true)
    .description('在会话开头注入任务清单规则与当前状态。')
    .volatile(),
  injectOnCompaction: Schema.boolean()
    .default(true)
    .description('上下文压缩成功后，在下一次请求注入任务清单规则与当前状态。')
    .volatile(),
  injectAfterReply: Schema.boolean()
    .default(true)
    .description('智能体给出不含工具调用的中间文字回复后注入当前状态；工具调用步骤后、最终回复与手动中断不注入。')
    .volatile(),
  maxTasks: Schema.number()
    .min(1)
    .max(100)
    .step(1)
    .default(12)
    .description('状态中每棵树最多展示多少个任务。')
    .volatile(),
})

function liveConfig(input) {
  return {
    get injectOnStart() { return input.injectOnStart.get() },
    get injectOnCompaction() { return input.injectOnCompaction.get() },
    get injectAfterReply() { return input.injectAfterReply.get() },
    get maxTasks() { return input.maxTasks.get() },
  }
}

function log(ctx, level, message) {
  try { ctx.logger?.[level]?.('task-state: ' + message) } catch { /* 日志不可用不影响功能 */ }
}

function activeMode(ctx, agent) {
  try {
    if (ctx.tools.getRegistration('timeline_tree', agent) !== undefined) return 'timeline'
    if (ctx.tools.getRegistration('todo_write', agent) !== undefined) return 'todo'
  } catch (error) {
    log(ctx, 'warn', '检测任务工具失败：' + (error?.message ?? error))
  }
  return 'none'
}

function readState(ctx, session, mode, maxTasks) {
  if (mode === 'none') return undefined
  let values
  try {
    values = ctx.sessionProjections.getProjections(session, ['timeline', 'todos']).values
  } catch (error) {
    log(ctx, 'warn', '读取任务状态投影失败：' + (error?.message ?? error))
    return undefined
  }
  return mode === 'timeline'
    ? formatTimelineState(values.timeline, maxTasks)
    : formatTodoState(values.todos)
}

function stateNotice(text, summary) {
  return createUserMessage({
    content: [{ type: 'text', text: stateBlock(text) }],
    source: { kind: 'task-state', form: 'notice', summary },
  })
}

export function apply(ctx, input) {
  const settings = liveConfig(input)
  /** session → 追踪状态。WeakMap 随 Session 回收，不跨会话泄漏。 */
  const records = new WeakMap()
  const recordOf = (session) => {
    let record = records.get(session)
    if (record === undefined) {
      record = {
        started: false,
        compacted: false,
        lastAssistantSeq: -1,
        servedAssistantSeq: -1,
      }
      records.set(session, record)
    }
    return record
  }

  // 记录压缩完成与中间回复；不在这里 append，避免在事件发布期间修改会话。
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      if (session === undefined || event === undefined) return
      const record = recordOf(session)
      if (event.type === 'turn/start') {
        record.lastAssistantSeq = -1
        record.servedAssistantSeq = -1
      } else if (event.type === 'assistant/message') {
        if (event.data?.interrupted === true) return
        const content = event.data?.message?.content
        // 工具调用步骤不是回复；空内容或纯推理也不算回复。
        if (!Array.isArray(content)) return
        if (content.some(block => block?.type === 'tool-call')) return
        if (!content.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '')) return
        record.lastAssistantSeq = event.seq
      } else if (event.type === 'compaction/end') {
        if (event.data?.error === undefined) record.compacted = true
      }
    } catch (error) {
      log(ctx, 'warn', '记录会话事件失败：' + (error?.message ?? error))
    }
  }), 'task-state: session markers')

  // prepend 确保本提醒排在本步原始指令消息之后；插件不改写任何已有消息，只追加一条自己的提醒。
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    try {
      const session = payload?.agent?.session
      if (session === undefined) return decision
      const record = recordOf(session)
      const cfg = settings
      const startDue = !record.started
      const compactDue = record.compacted
      const replyDue = record.lastAssistantSeq > record.servedAssistantSeq
      const startInject = startDue && cfg.injectOnStart
      const compactInject = compactDue && cfg.injectOnCompaction
      const replyInject = replyDue && cfg.injectAfterReply
      record.started = true
      record.compacted = false
      record.servedAssistantSeq = record.lastAssistantSeq
      if (!startInject && !compactInject && !replyInject) return decision

      const mode = activeMode(ctx, payload.agent)
      const includeRules = startInject || compactInject
      if (mode === 'none' && !includeRules) return decision
      const state = readState(ctx, session, mode, cfg.maxTasks)
      const text = buildReminder({ mode, includeRules, state })
      if (text === '') return decision
      const summary = includeRules ? '任务清单规则与状态' : '任务清单状态'
      return { ...decision, messages: [...decision.messages, stateNotice(text, summary)] }
    } catch (error) {
      log(ctx, 'warn', 'pre-step 注入失败：' + (error?.message ?? error))
      return decision
    }
  }, { prepend: true }), 'task-state: pre-step injection')
}
