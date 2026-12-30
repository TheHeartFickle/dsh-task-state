import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { apply, Config } from '../src/index.js'
import {
  TIMELINE_RULES,
  TODO_RULES,
  NO_TASK_TOOL,
  formatTimelineState,
  formatTodoState,
  yamlLike,
  stateBlock,
} from '../src/render.js'

const vol = value => ({ get: () => value })
const textOf = message => message.content.map(block => block.text ?? '').join('\n')
const taskMessages = decision => decision.messages.filter(message => message.source?.kind === 'task-state')

const BASELINE = [
  '<system-reminder>',
  'Instructions from: D:\\work\\AGENTS.md',
  '',
  '# 规则',
  '- 保留这条规则',
  '',
  '## 任务清单',
  '- 原 AGENTS.md 里的任务清单静态文字（插件不应改写）',
  '',
  '</system-reminder>',
].join('\n')

const timelineView = {
  trees: [{
    id: 'tree-1',
    title: '修复任务清单注入',
    tasks: [
      { id: 't1', parent: null, title: '调研', status: 'done', done: [1, 1], note: '完成调研', priority: null },
      { id: 't2', parent: null, title: '实现功能', status: 'active', done: [1, 3], note: '正在实现', priority: 'P0' },
      { id: 't3', parent: 't2', title: '补测试', status: 'pending', done: [0, 1], note: '', priority: null },
      { id: 't4', parent: 't2', title: '写文档', status: 'pending', done: [0, 1], note: '', priority: null },
    ],
  }],
  annotations: [],
  activeTreeId: 'tree-1',
}

const todoList = [
  { content: '写实现', status: 'in_progress' },
  { content: '写文档', status: 'pending' },
]

function createHost(options = {}) {
  const listeners = new Map()
  const warnings = []
  const mode = options.mode ?? 'timeline'
  const config = {
    injectOnStart: true,
    injectOnCompaction: true,
    injectAfterReply: true,
    maxTasks: 12,
    ...options.config,
  }
  const ctx = {
    logger: { info() {}, warn: message => warnings.push(message) },
    effect(fn) { fn(); return () => {} },
    on(event, fn, eventOptions = {}) {
      const list = listeners.get(event) ?? []
      if (eventOptions.prepend) list.unshift(fn)
      else list.push(fn)
      listeners.set(event, list)
      return () => {}
    },
    tools: {
      getRegistration(name) {
        if (name === 'timeline_tree') return mode === 'timeline' ? {} : undefined
        if (name === 'todo_write') return mode === 'todo' ? {} : undefined
        return undefined
      },
    },
    sessionProjections: {
      getProjections() {
        return { values: { timeline: options.timelineView ?? timelineView, todos: options.todos ?? todoList } }
      },
    },
  }
  apply(ctx, Object.fromEntries(Object.entries(config).map(([key, value]) => [key, vol(value)])))
  const hooksOf = name => listeners.get(name) ?? []
  const fire = async (name, ...args) => {
    for (const hook of hooksOf(name)) await hook(...args)
  }
  const preStep = async (session, baseline) => {
    const baselineMessage = baseline === null || baseline === undefined
      ? undefined
      : createUserMessage({
        content: [{ type: 'text', text: baseline }],
        source: { kind: 'agent-instructions', form: 'instructions', baseline: true, changes: [] },
      })
    const inner = { kind: 'enter', messages: baselineMessage === undefined ? [] : [baselineMessage] }
    const run = async (index) => {
      if (index >= hooksOf('agent/pre-step').length) return inner
      return hooksOf('agent/pre-step')[index]({ agent: { session } }, () => run(index + 1))
    }
    return run(0)
  }
  let seq = 0
  const emit = async (session, type, data = {}) => {
    const event = { type, seq: seq++, data }
    await fire('session/event', session, event)
    return event
  }
  return { ctx, warnings, preStep, emit, mode }
}

const EXPECTED_TIMELINE_STATE = [
  'selectedTree: tree-1',
  'trees:',
  '  - id: tree-1',
  '    title: 修复任务清单注入',
  '    status: active',
  '    unfinished: 3',
  '    tasks:',
  '      - id: t2',
  '        title: 实现功能',
  '        status: active',
  '        done: [1, 3]',
  '        note: 正在实现',
  '        priority: P0',
  '        children:',
  '          - id: t3',
  '            title: 补测试',
  '            status: pending',
  '          - id: t4',
  '            title: 写文档',
  '            status: pending',
].join('\n')

const EXPECTED_TODO_STATE = [
  'todos:',
  '  - content: 写实现',
  '    status: in_progress',
  '  - content: 写文档',
  '    status: pending',
].join('\n')

const START_TEXT = '任务清单规则：\n' + TIMELINE_RULES + '\n\n' + EXPECTED_TIMELINE_STATE

test('timeline 状态只输出缩进 YAML 风格文本：父子关系靠 children 缩进，不输出原始 JSON', () => {
  const state = formatTimelineState(timelineView, 12)
  assert.equal(state, EXPECTED_TIMELINE_STATE)
  assert.equal(state.includes('{"'), false)
  assert.equal(state.includes('"selectedTree"'), false)
  assert.equal(state.includes('groups:'), false)
  assert.equal(state.includes('parent:'), false)
  assert.equal(state.includes('属于'), false)

  const annotated = formatTimelineState({
    ...timelineView,
    annotations: [
      { id: 'a1', target: { kind: 'tree', tree: 'tree-1' }, reply: null, control: { action: 'pause' } },
      { id: 'a2', target: { kind: 'tree', tree: 'tree-1' }, reply: { text: '已回复', createdAt: 1 }, control: undefined },
    ],
  }, 12)
  assert.ok(annotated.includes([
    'openAnnotations:',
    '  - id: a1',
    '    target:',
    '      kind: tree',
    '      tree: tree-1',
    '    requestedAction: pause',
  ].join('\n')))
  assert.equal(annotated.includes('a2'), false)
  assert.equal(annotated.includes('用户讨论'), false)

  assert.equal(formatTimelineState({ trees: [], annotations: [], activeTreeId: null }, 12), undefined)
  assert.equal(formatTimelineState(undefined, 12), undefined)
  assert.equal(formatTimelineState({
    trees: [{ id: 'done-tree', title: '已完成', tasks: [{ id: 'd1', parent: null, title: '完成', status: 'done', done: [1, 1] }] }],
    annotations: [],
    activeTreeId: 'done-tree',
  }, 12), undefined)
  const annotationOnly = formatTimelineState({
    trees: [],
    annotations: [{ id: 'a1', target: { kind: 'session' }, reply: null, control: { action: 'pause' } }],
    activeTreeId: null,
  }, 12)
  assert.ok(annotationOnly.includes('openAnnotations:'))
  assert.ok(annotationOnly.includes('trees: []'))
  const capped = formatTimelineState(timelineView, 2)
  assert.ok(capped.includes('      - id: t2'))
  assert.ok(capped.includes('          - id: t3'))
  assert.equal(capped.includes('id: t4'), false)
  assert.ok(capped.includes('    omitted: 1'))
})

test('todo 状态与通用 YAML 渲染', () => {
  assert.equal(formatTodoState(todoList), EXPECTED_TODO_STATE)
  assert.equal(formatTodoState(null), undefined)
  assert.equal(formatTodoState([]), undefined)
  assert.equal(formatTodoState([{ content: '完成', status: 'completed' }]), undefined)
  assert.equal(formatTodoState([{ content: '完成', status: 'completed' }, { content: '继续', status: 'pending' }]), 'todos:\n  - content: 继续\n    status: pending')
  assert.equal(yamlLike({ title: 'a: b', empty: [], nested: { ok: true } }), 'title: "a: b"\nempty: []\nnested:\n  ok: true')
})

test('会话开头只注入规则与 YAML 状态，不出现触发原因、插件自述或 AGENTS.md 改写的痕迹', async () => {
  const host = createHost()
  const session = { id: 's-start' }
  const decision = await host.preStep(session, BASELINE)
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[0].source.kind, 'agent-instructions')
  assert.equal(decision.messages[0].source.baseline, true)
  assert.equal(textOf(decision.messages[0]), BASELINE)
  const message = decision.messages[1]
  assert.equal(message.source.kind, 'task-state')
  assert.equal(message.source.form, 'notice')
  assert.equal(message.source.summary, '任务清单规则与状态')
  const text = textOf(message)
  assert.equal(text, stateBlock(START_TEXT))
  assert.ok(text.startsWith('<system-reminder>\n任务清单规则：\n'))
  for (const banned of ['dsh-task-state', '插件', '会话开头', '上下文压缩后', '非最终回复后', '当前状态', '不是新的用户请求']) {
    assert.equal(text.includes(banned), false, 'unexpected text: ' + banned)
  }
  assert.equal((await host.preStep(session, null)).messages.length, 0)
})

test('压缩成功后重新注入规则与状态，失败压缩不注入；无 AGENTS.md 基线也能注入', async () => {
  const host = createHost()
  const session = { id: 's-compact' }
  await host.preStep(session, BASELINE)
  await host.emit(session, 'compaction/end', { error: 'boom' })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)
  await host.emit(session, 'compaction/end', {})
  const decision = await host.preStep(session, null)
  assert.equal(decision.messages.length, 1)
  const message = decision.messages[0]
  assert.equal(message.source.kind, 'task-state')
  assert.equal(message.source.summary, '任务清单规则与状态')
  const text = textOf(message)
  assert.equal(text, stateBlock(START_TEXT))
  assert.equal(text.includes('压缩后'), false)
})

test('工具调用步骤后不注入；只有不含工具调用的中间文字回复后只注入 YAML 状态', async () => {
  const host = createHost()
  const session = { id: 's-reply' }
  await host.emit(session, 'turn/start', { turn: 1 })
  assert.equal(taskMessages(await host.preStep(session, BASELINE)).length, 1)

  // 每一步工具调用都会产生一条带 tool-call 的 assistant/message，不能触发注入
  await host.emit(session, 'assistant/message', { turn: 1, step: 1, interrupted: false, message: { content: [{ type: 'text', text: '先查一下' }, { type: 'tool-call', id: 'c1' }] } })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)

  // 只有非中断、不含工具调用的文字回复才标记，在本步继续时注入状态
  await host.emit(session, 'assistant/message', { turn: 1, step: 2, interrupted: false, message: { content: [{ type: 'text', text: '阶段结论' }] } })
  const afterReply = await host.preStep(session, null)
  assert.equal(afterReply.messages.length, 1)
  const message = afterReply.messages[0]
  assert.equal(message.source.kind, 'task-state')
  assert.equal(message.source.summary, '任务清单状态')
  const text = textOf(message)
  assert.equal(text, stateBlock(EXPECTED_TIMELINE_STATE))
  assert.equal(text.includes('任务清单规则'), false)
  for (const banned of ['非最终回复后', '中间回复', 'dsh-task-state', '插件', '当前状态']) {
    assert.equal(text.includes(banned), false, 'unexpected text: ' + banned)
  }
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)

  // 中断的文字消息、空内容、纯推理都不标记
  await host.emit(session, 'assistant/message', { turn: 1, step: 3, interrupted: true, message: { content: [{ type: 'text', text: '被打断' }] } })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)
  await host.emit(session, 'assistant/message', { turn: 1, step: 4, interrupted: false, message: { content: [] } })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)
  await host.emit(session, 'assistant/message', { turn: 1, step: 5, interrupted: false, message: { content: [{ type: 'reasoning', text: '只有推理' }] } })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)

  // 最终回复后回合结束；下一回合不补发上一回合的回复状态
  await host.emit(session, 'assistant/message', { turn: 1, step: 6, interrupted: false, message: { content: [{ type: 'text', text: '最终答复' }] } })
  await host.emit(session, 'turn/end', { turn: 1 })
  await host.emit(session, 'turn/start', { turn: 2 })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)
})

test('todo 模式注入 todo_write 规则与 YAML 列表；timeline 优先；无工具时只发一行事实说明且不再发状态', async () => {
  const todoHost = createHost({ mode: 'todo' })
  const todoDecision = await todoHost.preStep({ id: 's-todo' }, BASELINE)
  assert.equal(todoDecision.messages.length, 2)
  const todoText = textOf(taskMessages(todoDecision)[0])
  assert.equal(todoText, stateBlock('任务清单规则：\n' + TODO_RULES + '\n\n' + EXPECTED_TODO_STATE))
  assert.equal(todoText.includes('timeline_tree'), false)

  const both = createHost()
  both.ctx.tools.getRegistration = name => (name === 'timeline_tree' || name === 'todo_write' ? {} : undefined)
  const bothText = textOf(taskMessages(await both.preStep({ id: 's-both' }, null))[0])
  assert.ok(bothText.includes('任务清单规则：\n' + TIMELINE_RULES))

  const none = createHost({ mode: 'none' })
  const session = { id: 's-none' }
  await none.emit(session, 'turn/start', { turn: 1 })
  const noneDecision = await none.preStep(session, BASELINE)
  assert.equal(noneDecision.messages.length, 2)
  const noneMessage = taskMessages(noneDecision)[0]
  assert.equal(noneMessage.source.summary, '任务清单规则与状态')
  assert.equal(textOf(noneMessage), stateBlock(NO_TASK_TOOL))
  await none.emit(session, 'assistant/message', { interrupted: false })
  assert.equal(taskMessages(await none.preStep(session, null)).length, 0)
})

test('全部完成或没有未完成任务时不注入状态；只保留仍有未完成任务的任务树与 todo', async () => {
  const allDoneView = {
    trees: [{
      id: 'tree-done',
      title: '已完成树',
      tasks: [
        { id: 'd1', parent: null, title: '完成一', status: 'done', done: [1, 1] },
        { id: 'd2', parent: 'd1', title: '完成二', status: 'done', done: [1, 1] },
      ],
    }],
    annotations: [],
    activeTreeId: 'tree-done',
  }
  const host = createHost({ timelineView: allDoneView })
  const session = { id: 's-all-done' }
  await host.emit(session, 'turn/start', { turn: 1 })
  const start = await host.preStep(session, BASELINE)
  assert.equal(taskMessages(start).length, 1)
  const startText = textOf(taskMessages(start)[0])
  assert.equal(startText, stateBlock('任务清单规则：\n' + TIMELINE_RULES))
  assert.equal(startText.includes('selectedTree'), false)
  assert.equal(startText.includes('trees:'), false)
  await host.emit(session, 'assistant/message', { turn: 1, step: 1, interrupted: false, message: { content: [{ type: 'text', text: '中间回复' }] } })
  assert.equal(taskMessages(await host.preStep(session, null)).length, 0)

  const mixedView = {
    trees: [
      allDoneView.trees[0],
      { id: 'tree-active', title: '进行中树', tasks: [{ id: 'a1', parent: null, title: '继续做', status: 'active', done: [1, 2] }] },
    ],
    annotations: [],
    activeTreeId: 'tree-active',
  }
  const mixed = createHost({ timelineView: mixedView })
  const mixedText = textOf(taskMessages(await mixed.preStep({ id: 's-mixed' }, null))[0])
  assert.ok(mixedText.includes('selectedTree: tree-active'))
  assert.ok(mixedText.includes('title: 进行中树'))
  assert.equal(mixedText.includes('tree-done'), false)
  assert.equal(mixedText.includes('已完成树'), false)

  const todoDoneHost = createHost({ mode: 'todo', todos: [{ content: '已完成', status: 'completed' }] })
  const todoDoneSession = { id: 's-todo-done' }
  await todoDoneHost.emit(todoDoneSession, 'turn/start', { turn: 1 })
  const todoStart = textOf(taskMessages(await todoDoneHost.preStep(todoDoneSession, BASELINE))[0])
  assert.equal(todoStart, stateBlock('任务清单规则：\n' + TODO_RULES))
  assert.equal(todoStart.includes('todos:'), false)
  await todoDoneHost.emit(todoDoneSession, 'assistant/message', { turn: 1, step: 1, interrupted: false, message: { content: [{ type: 'text', text: '中间回复' }] } })
  assert.equal(taskMessages(await todoDoneHost.preStep(todoDoneSession, null)).length, 0)

  const todoMixedHost = createHost({ mode: 'todo', todos: [{ content: '已完成', status: 'completed' }, { content: '继续做', status: 'in_progress' }] })
  const todoMixedText = textOf(taskMessages(await todoMixedHost.preStep({ id: 's-todo-mixed' }, null))[0])
  assert.ok(todoMixedText.includes('content: 继续做'))
  assert.equal(todoMixedText.includes('已完成'), false)
})

test('配置开关：关闭开头、压缩、中间回复注入时不再注入；maxTasks 限制每棵树任务数', async () => {
  const noStart = createHost({ config: { injectOnStart: false } })
  const s1 = { id: 's-config-1' }
  await noStart.emit(s1, 'turn/start', { turn: 1 })
  const d1 = await noStart.preStep(s1, BASELINE)
  assert.equal(taskMessages(d1).length, 0)
  assert.equal(textOf(d1.messages[0]), BASELINE)
  await noStart.emit(s1, 'assistant/message', { interrupted: false, message: { content: [{ type: 'text', text: '中间说明' }] } })
  const afterReply = await noStart.preStep(s1, null)
  assert.equal(taskMessages(afterReply).length, 1)
  assert.equal(textOf(afterReply.messages[0]), stateBlock(EXPECTED_TIMELINE_STATE))

  const noCompact = createHost({ config: { injectOnCompaction: false } })
  const s2 = { id: 's-config-2' }
  await noCompact.preStep(s2, BASELINE)
  await noCompact.emit(s2, 'compaction/end', {})
  const d2 = await noCompact.preStep(s2, BASELINE)
  assert.equal(taskMessages(d2).length, 0)

  const noReply = createHost({ config: { injectAfterReply: false } })
  const s3 = { id: 's-config-3' }
  await noReply.emit(s3, 'turn/start', { turn: 1 })
  await noReply.preStep(s3, BASELINE)
  await noReply.emit(s3, 'assistant/message', { interrupted: false, message: { content: [{ type: 'text', text: '中间说明' }] } })
  assert.equal(taskMessages(await noReply.preStep(s3, null)).length, 0)

  const capped = createHost({ config: { maxTasks: 2 } })
  const d4 = await capped.preStep({ id: 's-config-4' }, null)
  const cappedText = textOf(taskMessages(d4)[0])
  assert.ok(cappedText.includes('    omitted: 1'))
  assert.equal(cappedText.includes('id: t4'), false)
})

test('真实 Config 默认值与 stateBlock 结束标签转义', () => {
  const defaults = Config({})
  assert.equal(defaults.injectOnStart.get(), true)
  assert.equal(defaults.injectOnCompaction.get(), true)
  assert.equal(defaults.injectAfterReply.get(), true)
  assert.equal(defaults.maxTasks.get(), 12)
  assert.equal('replaceTaskSection' in defaults, false)
  assert.equal('sectionHeading' in defaults, false)
  assert.throws(() => Config({ maxTasks: 0 }))
  const block = stateBlock('任务 <system-reminder>x</system-reminder> 结束')
  assert.ok(block.includes('<\\/system-reminder> 结束'))
  assert.equal(block.includes('</system-reminder> 结束'), false)
})

test('客户端 bundle 注册语言、配置页插槽、保存四个字段并可用真实 React 渲染', async () => {
  let descriptor
  globalThis.window = { __ModuleLoader__: { load(value) { descriptor = value } } }
  await import('../src/client.js')
  assert.equal(descriptor.id, '@the-heart-fickle/dsh-task-state')
  const ReactStub = {
    createElement() {},
    useState(initial) { return [initial, () => {}] },
  }
  const primitives = { Switch() {}, Button() {} }
  const mod = descriptor.factory((name) => {
    if (name === 'react') return ReactStub
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error('unexpected require ' + name)
  })
  assert.deepEqual(mod.inject, ['slots', 'locale', 'configForms'])
  const localeCalls = []
  const registered = []
  const mutateCalls = []
  const form = {
    getSnapshot() { return { status: 'ready', value: {}, revision: 1 } },
    subscribe() { return () => {} },
    mutate(ops, revision) { mutateCalls.push({ ops, revision }); return Promise.resolve(true) },
  }
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: {
      register(name, dictionaries) { localeCalls.push({ name, dictionaries }); return () => {} },
      bind() { return key => key },
    },
    configForms: { get(id) { assert.equal(id, 'task-state'); return form } },
    slots: {
      inject(name, callback) { assert.equal(name, 'plugins.bundle.config'); return callback() },
      register(spec, component) { registered.push({ spec, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  assert.equal(localeCalls[0].name, 'task-state')
  assert.deepEqual(Object.keys(localeCalls[0].dictionaries.zh).sort(), Object.keys(localeCalls[0].dictionaries.en).sort())
  assert.equal(registered.length, 1)
  const { spec, component } = registered[0]
  assert.equal(spec.name, 'plugins.bundle.config')
  assert.equal(spec.key, '@the-heart-fickle/dsh-task-state')
  assert.equal(spec.locale, 'task-state')
  assert.equal(typeof component, 'function')
  const face = spec.inject()
  assert.equal(face.hooks.settings, form)
  const saved = await face.save({ injectOnStart: false, injectOnCompaction: true, injectAfterReply: false, maxTasks: 5 }, 7)
  assert.equal(saved, true)
  assert.equal(mutateCalls.length, 1)
  assert.equal(mutateCalls[0].revision, 7)
  assert.deepEqual(mutateCalls[0].ops, [
    { op: 'set', path: ['injectOnStart'], value: false },
    { op: 'set', path: ['injectOnCompaction'], value: true },
    { op: 'set', path: ['injectAfterReply'], value: false },
    { op: 'set', path: ['maxTasks'], value: 5 },
  ])

  const realRegistered = []
  const realMod = descriptor.factory((name) => {
    if (name === 'react') return React
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error('unexpected require ' + name)
  })
  realMod.apply({
    effect(fn) { fn(); return () => {} },
    locale: { register() { return () => {} }, bind() { return key => key } },
    configForms: { get() { return form } },
    slots: {
      inject(name, callback) { return callback() },
      register(spec, component) { realRegistered.push({ spec, component }); return () => {} },
    },
  })
  const Settings = realRegistered[0].component
  const dict = localeCalls[0].dictionaries.zh
  const t = key => dict[key] ?? key
  const html = renderToStaticMarkup(React.createElement(Settings, {
    t,
    useSettings: selector => selector({
      status: 'ready',
      writable: true,
      revision: 3,
      value: { injectOnStart: true, injectOnCompaction: true, injectAfterReply: true, maxTasks: 12 },
    }),
    useLocale: selector => selector({ active: 'zh' }),
  }))
  assert.match(html, /任务清单状态/)
  assert.match(html, /未完成任务状态/)
  assert.doesNotMatch(html, /AGENTS\.md/)
  assert.match(html, /会话开头注入/)
  assert.match(html, /压缩后注入/)
  assert.match(html, /中间回复后注入/)
  assert.match(html, /每棵树最多展示的任务数/)
  assert.match(html, /id="task-state-max"/)
  assert.match(html, /当前为已保存配置/)
  assert.doesNotMatch(html, /替换任务清单章节|task-state-heading|非最终回复后注入|不读取也不修改/)
  const loading = renderToStaticMarkup(React.createElement(Settings, {
    t,
    useSettings: selector => selector({ status: 'loading', writable: false, value: undefined }),
    useLocale: selector => selector({ active: 'zh' }),
  }))
  assert.match(loading, /正在加载配置…/)
})
