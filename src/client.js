window.__ModuleLoader__.load({
  id: "@the-heart-fickle/dsh-task-state",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    var React = require("react");
    var primitives = require("@deepseek-ai/dsh-client-ui-primitives/client");
    var h = React.createElement;
    var PLUGIN_NAME = "@the-heart-fickle/dsh-task-state";
    var CONFIG_ID = "task-state";
    var LOCALE = "task-state";

    var zh = {
      title: "任务清单状态",
      description: "在会话开头、上下文压缩后与中间文字回复后，按当前可见的任务工具注入任务清单规则与未完成任务状态。",
      injection: "注入时机",
      injectOnStart: "会话开头注入",
      injectOnStartHint: "在会话开头注入任务清单规则与当前状态。",
      injectOnCompaction: "压缩后注入",
      injectOnCompactionHint: "在上下文压缩成功后重新注入任务清单规则与当前状态。",
      injectAfterReply: "中间回复后注入",
      injectAfterReplyHint: "智能体给出不含工具调用的文字回复（仍将继续工作）后注入当前状态；工具调用步骤后、最终回复与手动中断不注入。",
      statusSection: "状态内容",
      maxTasks: "每棵树最多展示的任务数",
      maxTasksHint: "Timeline 状态里每棵树最多列出多少个任务（1–100）；todo 列表始终完整显示。",
      save: "保存",
      saving: "保存中…",
      saved: "已保存",
      saveFailed: "保存失败，请重试",
      unsaved: "有未保存的修改",
      discard: "放弃修改",
      upToDate: "当前为已保存配置",
      loading: "正在加载配置…",
      settingsUnavailable: "当前无法读取此插件的配置。",
      readOnly: "当前配置为只读。",
      invalidMaxTasks: "任务数上限必须是 1 到 100 之间的整数。",
      autoDetectNote: "按当前智能体可见的工具选择 timeline 或 todo_write；全部完成时不注入状态。",
    };
    var en = {
      title: "Task list state",
      description: "Injects task-list rules and unfinished task state for the visible task tool at session start, after compaction, and after intermediate text-only replies.",
      injection: "Injection timing",
      injectOnStart: "Inject at session start",
      injectOnStartHint: "Inject task-list rules and the current state when the session begins.",
      injectOnCompaction: "Inject after compaction",
      injectOnCompactionHint: "Reinject task-list rules and the current state after context compaction succeeds.",
      injectAfterReply: "Inject after intermediate replies",
      injectAfterReplyHint: "Inject the current state after an intermediate text-only agent reply that makes no tool calls and will continue working; skipped after tool-call steps, final replies, and manual interruptions.",
      statusSection: "State content",
      maxTasks: "Maximum tasks shown per tree",
      maxTasksHint: "How many tasks are listed per tree in Timeline state (1–100); todo lists are always shown in full.",
      save: "Save",
      saving: "Saving…",
      saved: "Saved",
      saveFailed: "Save failed. Try again.",
      unsaved: "Unsaved changes",
      discard: "Discard",
      upToDate: "Saved configuration",
      loading: "Loading configuration…",
      settingsUnavailable: "This plugin's configuration is unavailable.",
      readOnly: "Configuration is read-only.",
      invalidMaxTasks: "Maximum tasks must be an integer from 1 to 100.",
      autoDetectNote: "Uses timeline or todo_write according to the tools visible to the agent; skips state injection when all tasks are complete.",
    };
    var dictionaries = { zh: zh, en: en };

    var inputStyle = {
      border: "0.5px solid var(--dsw-alias-border-l1)",
      background: "var(--dsw-alias-bg-base)",
      borderRadius: "var(--dsw-radius-md, 8px)",
      color: "var(--dsw-alias-label-primary)",
      padding: "7px 9px",
      height: "34px",
      boxSizing: "border-box",
      width: "100%",
      font: "inherit",
    };
    var muted = { color: "var(--dsw-alias-label-secondary)", fontSize: "0.82em", lineHeight: 1.5 };
    var sectionStyle = { borderTop: "0.5px solid var(--dsw-alias-border-l1)", paddingTop: "16px", display: "grid", gap: "10px" };
    var rowStyle = { display: "flex", alignItems: "center", gap: "12px", padding: "6px 0" };
    var fieldStyle = { display: "grid", gap: "6px", maxWidth: "360px" };

    function SwitchRow(props) {
      return h("div", { style: rowStyle },
        h("div", { style: { flex: "1", minWidth: 0 } },
          h("div", { style: { fontSize: "0.92em" } }, props.label),
          h("div", { style: muted }, props.hint)
        ),
        h(primitives.Switch, {
          checked: props.checked,
          label: props.label,
          disabled: props.disabled,
          onChange: props.onChange,
        })
      );
    }

    function Settings(props) {
      var t = props.t;
      var source = props.useSettings(function (snapshot) { return snapshot; });
      var draftState = React.useState(null);
      var draft = draftState[0];
      var setDraft = draftState[1];
      var savingState = React.useState(false);
      var saving = savingState[0];
      var setSaving = savingState[1];
      var messageState = React.useState(null);
      var message = messageState[0];
      var setMessage = messageState[1];

      if (source.status !== "ready" || source.value === undefined) {
        return h("div", { style: { display: "grid", gap: "10px", paddingBottom: "16px" } },
          h("p", { role: "status", style: muted }, t(source.status === "loading" ? "loading" : "settingsUnavailable"))
        );
      }

      var value = draft !== null ? draft : source.value;
      var dirty = draft !== null;
      var maxTasksInvalid = !Number.isInteger(value.maxTasks) || value.maxTasks < 1 || value.maxTasks > 100;
      var locked = saving || !source.writable;

      function edit(patch) {
        setDraft(Object.assign({}, value, patch));
        setMessage(null);
      }
      function submit() {
        if (saving || maxTasksInvalid || !dirty) return;
        setSaving(true);
        setMessage(null);
        Promise.resolve(props.save(value, source.revision)).then(function (accepted) {
          if (accepted) {
            setDraft(null);
            setMessage("saved");
          } else {
            setMessage("saveFailed");
          }
        }, function () {
          setMessage("saveFailed");
        }).then(function () {
          setSaving(false);
        });
      }

      var statusText = message === null
        ? (dirty ? t("unsaved") : t("upToDate"))
        : t(message);

      return h("div", { style: { display: "grid", gap: "16px", paddingBottom: "20px" } },
        h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" } },
          h("div", { style: { flex: "1", minWidth: "180px" } },
            h("h2", { style: { margin: 0, fontSize: "16px", fontWeight: 500 } }, t("title")),
            h("p", { style: Object.assign({ margin: "4px 0 0" }, muted) }, t("description"))
          ),
          h("span", {
            role: "status",
            style: { fontSize: "0.82em", color: message === "saveFailed" ? "var(--dsw-alias-state-error-primary)" : "var(--dsw-alias-label-secondary)" },
          }, statusText),
          dirty ? h(primitives.Button, {
            variant: "outline",
            disabled: saving,
            onClick: function () { setDraft(null); setMessage(null); },
          }, t("discard")) : null,
          h(primitives.Button, {
            variant: "primary",
            disabled: !dirty || locked || maxTasksInvalid,
            onClick: submit,
          }, saving ? t("saving") : t("save"))
        ),
        h("section", { style: sectionStyle, "aria-label": t("injection") },
          h("h3", { style: { margin: 0, fontSize: "14px", fontWeight: 500 } }, t("injection")),
          h(SwitchRow, {
            label: t("injectOnStart"),
            hint: t("injectOnStartHint"),
            checked: value.injectOnStart,
            disabled: locked,
            onChange: function (next) { edit({ injectOnStart: next }); },
          }),
          h(SwitchRow, {
            label: t("injectOnCompaction"),
            hint: t("injectOnCompactionHint"),
            checked: value.injectOnCompaction,
            disabled: locked,
            onChange: function (next) { edit({ injectOnCompaction: next }); },
          }),
          h(SwitchRow, {
            label: t("injectAfterReply"),
            hint: t("injectAfterReplyHint"),
            checked: value.injectAfterReply,
            disabled: locked,
            onChange: function (next) { edit({ injectAfterReply: next }); },
          })
        ),
        h("section", { style: sectionStyle, "aria-label": t("statusSection") },
          h("h3", { style: { margin: 0, fontSize: "14px", fontWeight: 500 } }, t("statusSection")),
          h("div", { style: fieldStyle },
            h("label", { htmlFor: "task-state-max", style: { fontSize: "0.9em" } }, t("maxTasks")),
            h("input", {
              id: "task-state-max",
              type: "number",
              min: 1,
              max: 100,
              step: 1,
              value: value.maxTasks,
              disabled: locked,
              "aria-invalid": maxTasksInvalid,
              style: inputStyle,
              onChange: function (event) { edit({ maxTasks: Number(event.currentTarget.value) }); },
            }),
            h("div", { style: muted }, t("maxTasksHint")),
            maxTasksInvalid ? h("div", { role: "alert", style: { color: "var(--dsw-alias-state-error-primary)", fontSize: "0.82em" } }, t("invalidMaxTasks")) : null
          ),
          h("p", { style: Object.assign({ margin: 0 }, muted) }, t("autoDetectNote")),
          !source.writable ? h("p", { role: "status", style: { margin: 0 } }, t("readOnly")) : null
        )
      );
    }

    function apply(ctx) {
      ctx.effect(function () {
        return ctx.locale.register(LOCALE, dictionaries);
      }, "task-state: labels");
      var settings = ctx.configForms.get(CONFIG_ID);
      ctx.slots.inject("plugins.bundle.config", function () {
        return ctx.slots.register({
          name: "plugins.bundle.config",
          key: PLUGIN_NAME,
          locale: LOCALE,
          inject: function () {
            return {
              hooks: { settings: settings, locale: ctx.locale },
              save: function (value, revision) {
                return settings.mutate([
                  { op: "set", path: ["injectOnStart"], value: Boolean(value.injectOnStart) },
                  { op: "set", path: ["injectOnCompaction"], value: Boolean(value.injectOnCompaction) },
                  { op: "set", path: ["injectAfterReply"], value: Boolean(value.injectAfterReply) },
                  { op: "set", path: ["maxTasks"], value: Number(value.maxTasks) },
                ], revision);
              },
            };
          },
        }, Settings);
      });
    }

    exports.apply = apply;
    exports.inject = ["slots", "locale", "configForms"];
    return module.exports;
  },
});
