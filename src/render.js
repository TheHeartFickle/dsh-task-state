// 纯渲染逻辑：按当前可用任务工具生成规则文本，并把状态摘要渲染为缩进 YAML 风格文本。

export const TIMELINE_RULES = [
  '- 需要 3 步以上或多次工具调用时，先用 timeline_tree 开始任务树，再用 timeline_tasks 拆出可验证的任务项。',
  '- 同一时刻只保留一个 active 任务；每完成一项，立即调用 timeline_tasks 将其标为 done 并写明 note，再开始下一项。',
  '- 计划变化时立即用 timeline_tasks 重写清单，替换或删除失效项（标为 retired），不保留过时的 active 项。',
  '- 只要本轮建过清单，给最终答复前调用 timeline_pull 核对未完成项并收尾：完成项标 done，放弃项标 retired；只有确实在等用户输入时才允许保留 pending/paused 并写明等待什么。',
  '- 任务树是进度账本，不是开场装饰；不能只在开头列一次。',
].join('\n')

export const TODO_RULES = [
  '- 需要 3 步以上或多次工具调用时，先用 todo_write 建立完整待办列表，拆出可执行的步骤。',
  '- 每次调用 todo_write 都提交完整列表；每完成一项，立即把它标为 completed，再开始下一项。',
  '- 计划变化时立即用 todo_write 重写完整列表，移除失效项，不保留过时的 in_progress 项。',
  '- 给出最终答复前核对所有项：完成项标 completed；只有确实在等用户输入时才保留 pending/in_progress 并写明等待什么。',
  '- 待办列表是进度账本，不是开场装饰，不能只在开头列一次；DSH 会在新回合开始时清空待办列表，需要时重建。',
].join('\n')

export const NO_TASK_TOOL = '当前没有可用的任务清单工具；直接推进工作，不要声称已创建或更新任务清单。'

export function rulesFor(mode) {
  if (mode === 'timeline') return '任务清单规则：\n' + TIMELINE_RULES
  if (mode === 'todo') return '任务清单规则：\n' + TODO_RULES
  return NO_TASK_TOOL
}

const YAML_INDENT = '  '
const PRIORITY = { P0: 0, P1: 1, P2: 2, P3: 3 }

function priorityRank(task) {
  return PRIORITY[task.priority] ?? 9
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isEmptyCollection(value) {
  if (Array.isArray(value)) return value.length === 0
  if (isPlainObject(value)) return Object.keys(value).every(key => value[key] === undefined)
  return false
}

function isBlock(value) {
  if (isEmptyCollection(value)) return false
  if (Array.isArray(value)) return value.some(item => item !== null && typeof item === 'object')
  return isPlainObject(value)
}

function yamlScalar(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = String(value)
  if (text === '') return '""'
  if (
    /[\n\r\t]/.test(text)
    || /^\s|\s$/.test(text)
    || /^[-?:,\[\]{}#&*!|>'"%@]/.test(text)
    || /:\s/.test(text)
    || /\s#/.test(text)
    || /^(?:null|true|false|yes|no|on|off|~|-?\d+(?:\.\d+)?)$/i.test(text)
  ) {
    return JSON.stringify(text)
  }
  return text
}

function yamlInline(value) {
  if (Array.isArray(value)) return '[' + value.map(yamlInline).join(', ') + ']'
  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
    if (entries.length === 0) return '{}'
    return '{' + entries.map(([key, item]) => key + ': ' + yamlInline(item)).join(', ') + '}'
  }
  return yamlScalar(value)
}

function yamlObjectLines(object, indent) {
  const pad = YAML_INDENT.repeat(indent)
  const lines = []
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined) continue
    if (isBlock(value)) {
      lines.push(pad + key + ':')
      lines.push(...yamlValueLines(value, indent + 1))
    } else {
      lines.push(pad + key + ': ' + yamlInline(value))
    }
  }
  return lines
}

function yamlArrayLines(array, indent) {
  const pad = YAML_INDENT.repeat(indent)
  const lines = []
  for (const item of array) {
    if (isPlainObject(item)) {
      const entries = Object.entries(item).filter(([, value]) => value !== undefined)
      if (entries.length === 0) {
        lines.push(pad + '- {}')
        continue
      }
      const [firstKey, firstValue] = entries[0]
      if (isBlock(firstValue)) {
        lines.push(pad + '- ' + firstKey + ':')
        lines.push(...yamlValueLines(firstValue, indent + 2))
      } else {
        lines.push(pad + '- ' + firstKey + ': ' + yamlInline(firstValue))
      }
      const childPad = YAML_INDENT.repeat(indent + 1)
      for (const [key, value] of entries.slice(1)) {
        if (isBlock(value)) {
          lines.push(childPad + key + ':')
          lines.push(...yamlValueLines(value, indent + 2))
        } else {
          lines.push(childPad + key + ': ' + yamlInline(value))
        }
      }
    } else if (Array.isArray(item)) {
      if (item.length === 0) {
        lines.push(pad + '- []')
      } else {
        lines.push(pad + '-')
        lines.push(...yamlValueLines(item, indent + 1))
      }
    } else {
      lines.push(pad + '- ' + yamlInline(item))
    }
  }
  return lines
}

function yamlValueLines(value, indent) {
  if (Array.isArray(value)) return yamlArrayLines(value, indent)
  if (isPlainObject(value)) return yamlObjectLines(value, indent)
  return [YAML_INDENT.repeat(indent) + yamlInline(value)]
}

/** 把状态摘要对象渲染为带缩进的 YAML 风格文本。 */
export function yamlLike(value) {
  if (isBlock(value)) return yamlValueLines(value, 0).join('\n')
  return yamlInline(value)
}

function treeStatus(tasks) {
  const active = tasks.filter(task => task.status !== 'retired')
  if (active.length === 0) return 'pending'
  if (active.every(task => task.status === 'done')) return 'done'
  if (active.some(task => task.status === 'active')) return 'active'
  if (active.some(task => task.status === 'blocked')) return 'blocked'
  return 'pending'
}

function compactTask(task) {
  const node = { id: task.id, title: task.title, status: task.status }
  if (task.done[0] !== 0 || task.done[1] !== 1) node.done = task.done
  if (task.note) {
    const note = String(task.note).replace(/\s+/g, ' ').trim()
    if (note !== '') node.note = note.slice(0, 160)
  }
  if (task.priority != null) node.priority = task.priority
  return node
}

function summarizeTree(tree, maxTasks) {
  const tasks = Array.isArray(tree.tasks) ? tree.tasks : []
  const unfinished = tasks.filter(task => task.status !== 'done' && task.status !== 'retired').length
  if (unfinished === 0) return null
  const byId = new Map(tasks.map(task => [task.id, task]))
  const children = new Map()
  for (const task of tasks) {
    if (task.status === 'retired') continue
    const parentId = task.parent != null && byId.has(task.parent) && byId.get(task.parent).status !== 'retired'
      ? task.parent
      : null
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(task)
  }
  const relevantMemo = new Map()
  const isRelevant = (task) => {
    if (relevantMemo.has(task.id)) return relevantMemo.get(task.id)
    let relevant
    if (task.status === 'retired') relevant = false
    else if (task.status !== 'done') relevant = true
    else relevant = (children.get(task.id) ?? []).some(child => isRelevant(child))
    relevantMemo.set(task.id, relevant)
    return relevant
  }
  const compare = (a, b) => priorityRank(a) - priorityRank(b)
  let shown = 0
  const visit = (task) => {
    if (shown >= maxTasks) return null
    shown++
    const node = compactTask(task)
    const kids = (children.get(task.id) ?? []).filter(isRelevant).sort(compare)
    const visibleKids = []
    for (const child of kids) {
      const childNode = visit(child)
      if (childNode !== null) visibleKids.push(childNode)
    }
    if (visibleKids.length > 0) node.children = visibleKids
    return node
  }
  const roots = (children.get(null) ?? []).filter(isRelevant).sort(compare)
  const visible = []
  for (const root of roots) {
    const node = visit(root)
    if (node !== null) visible.push(node)
  }
  const relevantCount = tasks.filter(task => isRelevant(task)).length
  return {
    id: tree.id,
    title: tree.title,
    status: treeStatus(tasks),
    unfinished,
    ...(visible.length === 0 ? {} : { tasks: visible }),
    ...(relevantCount > shown ? { omitted: relevantCount - shown } : {}),
  }
}

/** 把 timeline 公开视图压成状态摘要：未完成任务按父子层级嵌套，另含未处理讨论。 */
export function timelineSummary(view, maxTasks) {
  const trees = view.trees.map(tree => summarizeTree(tree, maxTasks)).filter(tree => tree !== null)
  const annotations = Array.isArray(view.annotations) ? view.annotations : []
  const openAnnotations = annotations
    .filter(note => note.reply == null && (note.control === undefined || note.control.outcome == null))
    .slice(0, maxTasks)
    .map(({ id, target, control }) => ({
      id,
      target,
      ...(control === undefined ? {} : { requestedAction: control.action }),
    }))
  return {
    selectedTree: trees.some(tree => tree.id === view.activeTreeId) ? view.activeTreeId : null,
    trees,
    ...(openAnnotations.length === 0 ? {} : { openAnnotations }),
  }
}

export function formatTimelineState(view, maxTasks) {
  if (view === undefined || view === null || !Array.isArray(view.trees)) return undefined
  const summary = timelineSummary(view, maxTasks)
  if (summary.trees.length === 0 && summary.openAnnotations === undefined) return undefined
  return yamlLike(summary)
}

export function formatTodoState(todos) {
  if (!Array.isArray(todos)) return undefined
  const unfinished = todos.filter(item => item.status !== 'completed')
  if (unfinished.length === 0) return undefined
  return yamlLike({ todos: unfinished.map(item => ({ content: item.content, status: item.status })) })
}

/** 组合一次提醒正文：开头/压缩后是规则加状态，其余只有状态；不再添加触发原因等说明。 */
export function buildReminder({ mode, includeRules, state }) {
  const parts = []
  if (includeRules) parts.push(rulesFor(mode))
  if (mode !== 'none' && state !== undefined) parts.push(state)
  return parts.join('\n\n')
}

export function stateBlock(text) {
  return '<system-reminder>\n' + String(text).replaceAll('</system-reminder>', '<\\/system-reminder>') + '\n</system-reminder>'
}
