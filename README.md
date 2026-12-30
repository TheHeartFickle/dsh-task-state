# dsh-task-state

DSH 插件：按当前 agent 实际可见的任务工具（`timeline` 或 `todo_write`）生成任务清单规则与未完成任务状态，并在会话开头、上下文压缩后以及每次中间文字回复后注入。

## 行为

- **只追加消息**：插件不改写 `agent-instructions` 消息，只在本步消息末尾追加一条来源为 `task-state` 的 user 消息。若 `~/.dsh/AGENTS.md` 里仍保留旧的任务清单静态章节，会与插件注入的规则并存，应删除旧章节以免两套规则同时出现。
- **会话开头**：首次 `agent/pre-step` 追加任务清单规则；有未完成任务或未处理讨论时再附 YAML 状态。
- **上下文压缩后**：无错误的 `compaction/end` 之后，下一次 `agent/pre-step` 再次追加任务清单规则；有未完成任务或未处理讨论时再附 YAML 状态；不依赖压缩前的基线消息重新出现。
- **中间文字回复后**：不含 `tool-call`、非中断且有文字内容的 `assistant/message` 才记录待注入；下一步继续（即非最终回复）时，下一次 `agent/pre-step` 只追加 YAML 状态，不重复规则。携带 `tool-call` 的步骤、空内容、纯推理、手动中断和最终回复（回合结束，没有下一次 pre-step）都不注入。新回合的 `turn/start` 清除待注入标记。若同一步同时命中开头或压缩，则按“规则 + 状态”注入。
- **没有未完成任务时不注入状态**：timeline 只展示仍有未完成任务的任务树，且只列未完成任务及其祖先；全部完成或没有任务树时状态为空，不输出状态（开头/压缩后仍注入规则）。todo 只列 pending/in_progress，全部 completed 时不输出状态。存在未处理 `openAnnotations` 时仍输出这些讨论。
- **只读状态**：插件只读取 `sessionProjections` 的 `timeline` / `todos` 投影，不写入任务数据，也不调用任务工具。
- 关闭某个注入开关时，对应触发标记仍会被消费，不会之后补发旧事件。

注入文本统一用 `<system-reminder>` 包裹，并转义内容中的结束标签。正文不包含触发原因、插件自述或额外标题：开头和压缩后是“任务清单规则：”加规则列表；有未完成任务时再附空行与 YAML 状态；中间文字回复后只有 YAML 状态；没有可用任务工具时只在开头/压缩后注入一行“当前没有可用的任务清单工具；直接推进工作，不要声称已创建或更新任务清单。”，之后不再注入状态。

## 注入示例

### 会话开头 / 压缩后（timeline，且有未完成任务）

```text
<system-reminder>
任务清单规则：
- 需要 3 步以上或多次工具调用时，先用 timeline_tree 开始任务树，再用 timeline_tasks 拆出可验证的任务项。
- 同一时刻只保留一个 active 任务；每完成一项，立即调用 timeline_tasks 将其标为 done 并写明 note，再开始下一项。
- 计划变化时立即用 timeline_tasks 重写清单，替换或删除失效项（标为 retired），不保留过时的 active 项。
- 只要本轮建过清单，给最终答复前调用 timeline_pull 核对未完成项并收尾：完成项标 done，放弃项标 retired；只有确实在等用户输入时才允许保留 pending/paused 并写明等待什么。
- 任务树是进度账本，不是开场装饰；不能只在开头列一次。

selectedTree: tree-1
trees:
  - id: tree-1
    title: 修复插件
    status: active
    unfinished: 3
    tasks:
      - id: t2
        title: 实现
        status: active
        done: [1, 3]
        note: 正在改渲染
        priority: P0
        children:
          - id: t3
            title: 补测试
            status: pending
          - id: t4
            title: 写文档
            status: pending
</system-reminder>
```

全部完成或没有任务树时，正文只有“任务清单规则：”加规则列表，不含任何状态键。

### 中间文字回复后

```text
<system-reminder>
selectedTree: tree-1
trees:
  - id: tree-1
    title: 修复插件
    status: active
    unfinished: 3
    tasks:
      ...
</system-reminder>
```

### todo 模式

```text
<system-reminder>
任务清单规则：
- 需要 3 步以上或多次工具调用时，先用 todo_write 建立完整待办列表，拆出可执行的步骤。
- 每次调用 todo_write 都提交完整列表；每完成一项，立即把它标为 completed，再开始下一项。
- 计划变化时立即用 todo_write 重写完整列表，移除失效项，不保留过时的 in_progress 项。
- 给出最终答复前核对所有项：完成项标 completed；只有确实在等用户输入时才保留 pending/in_progress 并写明等待什么。
- 待办列表是进度账本，不是开场装饰，不能只在开头列一次；DSH 会在新回合开始时清空待办列表，需要时重建。

todos:
  - content: 写实现
    status: in_progress
  - content: 写文档
    status: pending
</system-reminder>
```

todo 列表中 `completed` 的项不显示；全部 completed 时不输出 `todos`，开头/压缩后只保留规则。

## 状态格式

状态由摘要对象经 `src/render.js` 的 `yamlLike` 渲染为带缩进的 YAML 风格文本，而不是一行原始 JSON：

- 对象字段写为 `key: value`，嵌套对象与列表按两空格缩进。
- timeline 任务按父子关系嵌套在父任务的 `children` 下；缩进直接表示层级，不再出现扁平列表里的 `parent` 字段，也不再用“属于……”这类说明文字。
- timeline 摘要字段：`selectedTree`；`trees` 每项含 `id`、`title`、`status`、`unfinished` 数量、嵌套 `tasks`（任务字段为 `id`、`title`、`status`、非默认时的 `done`、`note`（单行、最多 160 字）、`priority`、`children`），以及因 `maxTasks` 截断时的 `omitted`；未处理讨论列在 `openAnnotations`。
- 只有仍有未完成任务的任务树才会出现在 `trees` 中；任务树内只保留未完成任务及其祖先，已完成且无未完成子任务的叶子不显示。
- 状态没有可展示内容时（没有未完成任务、没有任务树、没有未处理讨论；或所有 todo 都已 completed）不注入状态，而不是输出空列表或 `status: done` 的树。仅有未处理讨论时输出 `selectedTree: null`、`trees: []` 与 `openAnnotations`。
- todo 摘要只含未完成项，每项含 `content`、`status`。
- 字符串通常不加引号；包含冒号、井号、换行或特殊开头字符时用双引号转义。

### timeline / todo 工具判定

每次注入时用 `ctx.tools.getRegistration(name, agent)` 读取该 agent 当前可见的工具：

| timeline_tree | todo_write | 注入内容 |
| --- | --- | --- |
| 可见 | 任意 | timeline 规则；有未完成任务或未处理讨论时附 timeline YAML 状态 |
| 不可见 | 可见 | todo 规则；有未完成 todo 时附 `todos` YAML 列表 |
| 不可见 | 不可见 | 开头/压缩后只注入一行无工具说明；中间文字回复后不注入 |

原生的工具限制（例如 Timeline 屏蔽 `todo_write`、子代理屏蔽 timeline 工具）会通过 `getRegistration` 反映出来。

## 配置

配置文件是 `cordis.patch.yml` 中行 `task-state` 的配置命名空间。所有字段为动态配置，保存后下一次触发即按新值生效。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `injectOnStart` | `true` | 会话开头注入规则与状态 |
| `injectOnCompaction` | `true` | 压缩成功后注入规则与状态 |
| `injectAfterReply` | `true` | 中间文字回复后注入状态（不注入全部完成的状态） |
| `maxTasks` | `12` | timeline 状态里每棵树最多展示的任务数，1–100 的整数；todo 列表始终完整显示所有未完成项 |

### 设置页

客户端 bundle（`src/client.js`）注册到插件详情页的 `plugins.bundle.config` 插槽：槽位键是包名 `@the-heart-fickle/dsh-task-state`，文案命名空间是 `task-state`。页面包含上述 4 个字段、保存与放弃按钮、未保存/已保存/失败状态、只读提示以及任务数上限的非法输入提示。设置页使用宿主提供的 React 与 `@deepseek-ai/dsh-client-ui-primitives/client`，通过 `configForms` 保存。

## 文件

```text
package.json          包与 dsh bundle/client 声明
cordis.patch.yml      Host 插件行（id: task-state）
dsh.plugin.json       插件元数据
src/index.js          服务端插件：事件追踪、规则与状态注入、配置
src/render.js         纯函数：规则文本、状态摘要、YAML 风格渲染、消息包裹
src/client.js         浏览器端设置页
locale/zh.json        插件列表中的中文标题与描述
locale/en.json        插件列表中的英文标题与描述
test/plugin.test.mjs  自动测试（node --test）
```

## 在 DSH 中启用

本目录是独立的本地插件包。需要时按以下步骤加入桌面 profile：

1. 在 `~/.dsh/profiles/desktop/package.json` 的 `dependencies` 中加入：
   ```json
   "@the-heart-fickle/dsh-task-state": "link:D:/git-project/dsh-task-state"
   ```
2. 在同一文件的 `dsh.profile.bundles` 数组中加入 `"@the-heart-fickle/dsh-task-state"`。
3. 在 profile 目录安装依赖：`dsh plugin --profile desktop install`。
4. 重启 DSH。若 `~/.dsh/AGENTS.md` 里仍有旧的 `## 任务清单` 静态章节，请先删除它，避免和插件注入的规则并存。

## 测试

```bash
cd dsh-task-state
npm test
```

测试使用真实 `@deepseek-ai/schemastery` 的 `Config`、真实 `@deepseek-ai/dsh-llm` 的 `createUserMessage` 和真实 React 服务器端渲染；用最小宿主模拟 pre-step 与 session 事件，覆盖 YAML 缩进与嵌套层级、会话开头、压缩成功/失败、无基线消息也能注入、工具调用步骤不触发而仅非最终文字回复后注入、全部完成时不注入状态、只保留未完成任务、timeline/todo/无工具模式、配置开关、注入正文不含标签与插件自述、设置页渲染与保存操作。

## License

MIT
