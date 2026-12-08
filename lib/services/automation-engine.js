const { createEventScopeGate, policyAffected, scopeForEvent } = require('../automation-event-scope');
const { evaluateAutomationPolicy } = require("../automation-policy-evidence");
const { createAutomationRuntime } = require("../lifecycle/automation-runtime");
const { automationMode } = require("../automation-mode");
const { evaluatePolicy } = require("../rule-policy");
const fs = require("node:fs");
const { writeJsonAtomic } = require("../atomic-json");
const homeEventReference = value =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : undefined;

/** Instance-scoped automation-engine; importing this module starts no background work. */
function createAutomationEngine({
  definitionStore,
  definitionService,
  runtime,
  ACTIVITY_HISTORY_PATH,
  CONFIG_PATH,
  HomeState,
  config,
  currentAutomationEvidence,
  executeServiceSafe,
  haRequest,
  naturalizeReply,
  processNLCommand,
  speakReply,
  tryBroadcastIntent,
}) {
  const eventScope = createEventScopeGate(), evidenceEpochs = new Map();
  let generation = 0;
  let stopped = true;
  const ownsRuntime = !runtime;
  const unifiedRuns = Boolean(definitionStore || runtime?.durable);
  runtime ||= createAutomationRuntime({ journal: definitionStore?.executionStore() });
  const AutomationEngine = {
    refreshDefinitions() {
      if (!definitionService) return;
      const stored = definitionService.project("rule");
      if (stored.version === this.definitionVersion) return;
      generation++; runtime.cancelPrefix("rule:");
      this.rules = stored.items; this.enabled = true;
      this.definitionVersion = stored.version; this.storageFault = false;
    },
    mode(rule) {
      return automationMode("rule", rule, { enabled: this.enabled,
        blocked: stopped || this.storageFault || !runtime.active });
    },
    stop() {
      stopped = true;
      generation++;
      runtime.cancelPrefix("rule:");
      if (ownsRuntime) runtime.stop();
    },
    rules: [],
    history: [], // { id, ruleId, name, ts, scene, dryRun, actions, success, reply }
    HISTORY_MAX: 500,
    sseClients: new Set(),

    load() {
      stopped = false;
      generation++;
      runtime.cancelPrefix("rule:");
      if (ownsRuntime) runtime.start();
      if(!definitionStore&&config.automation?.definitionStorage)throw Error('自动化定义已迁移，必须使用统一存储');
      const storedDefinitions = definitionService ? definitionService.project('rule') : definitionStore?.read('rule');
      const auto = storedDefinitions ? {...storedDefinitions.settings,rules:storedDefinitions.items} : config.automation || {};
      this.definitionVersion=storedDefinitions?.version;
      this.definitionSettings={...auto};delete this.definitionSettings.rules;
      this.storageFault=false;
      this.rules = Array.isArray(auto.rules) ? auto.rules : [];
      this.enabled = auto.enabled !== false;
      this.defaultCooldown = auto.defaultCooldownSec || 300;
      this.committedDefinitions=structuredClone({rules:this.rules,enabled:this.enabled});
      try {
        const stored = JSON.parse(
          fs.readFileSync(ACTIVITY_HISTORY_PATH, "utf8"),
        );
        this.history = Array.isArray(stored.history)
          ? stored.history.slice(0, this.HISTORY_MAX)
          : [];
      } catch (e) {
        this.history = [];
        if (e.code !== "ENOENT")
          console.error("[Activity] History load failed:", e.message);
      }
      if (unifiedRuns) {
        const current = runtime.records().list({ limit: 100 })
          .filter(run => run.kind === "rule" && run.presentation).map(run => ({ ...run.presentation, runId: run.id }));
        const ids = new Set(current.map(item => item.id));
        this.history = [...current, ...this.history.filter(item => !ids.has(item.id))].slice(0, this.HISTORY_MAX);
      }
      console.log(
        `[Automation] Loaded ${this.rules.length} rules, ${this.history.length} historical activities (enabled=${this.enabled})`,
      );
    },

    // Execution history is an append-style local audit trail. Atomic replacement
    // prevents a service interruption from leaving partially written JSON.
    saveHistory() {
      try {
        const nextPath = `${ACTIVITY_HISTORY_PATH}.next`;
        fs.writeFileSync(
          nextPath,
          JSON.stringify(
            { version: 1, updatedAt: Date.now(), history: this.history.filter(item => !item.runId) },
            null,
            2,
          ),
        );
        fs.renameSync(nextPath, ACTIVITY_HISTORY_PATH);
      } catch (e) {
        console.error("[Activity] History save failed:", e.message);
      }
    },

    save() {
      if (definitionService) throw Object.assign(Error("请在统一自动化中编辑"), { code: "AUTOMATION_LEGACY_WRITER_RETIRED", statusCode: 410 });
      runtime.cancelPrefix("rule:condition:");
      if(definitionStore){
        try{
          const saved=definitionStore.replace('rule',{items:this.rules,settings:{...this.definitionSettings,enabled:this.enabled}},this.definitionVersion);
          this.definitionVersion=saved.version;
          this.committedDefinitions=structuredClone({rules:this.rules,enabled:this.enabled});
        }catch(e){
          this.rules=structuredClone(this.committedDefinitions.rules);this.enabled=this.committedDefinitions.enabled;
          this.storageFault=true;throw e;
        }
        return;
      }
      // A stale legacy instance must not repopulate files after migration.
      const persistedConfig=JSON.parse(fs.readFileSync(CONFIG_PATH,"utf8"));
      if(config.automation?.definitionStorage || persistedConfig.automation?.definitionStorage){
        this.storageFault=true;this.enabled=false;
        throw Error("自动化定义已迁移，必须使用统一存储");
      }
      config.automation = config.automation || {};
      config.automation.rules = this.rules;
      config.automation.enabled = this.enabled;
      try {
        // Re-read disk to merge — prevents overwriting concurrent changes (e.g. token rotation)
        const onDisk = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
        onDisk.automation = config.automation;
        writeJsonAtomic(CONFIG_PATH, onDisk);
      } catch (e) {
        console.error("[Automation] Save failed:", e.message);
      }
    },

    /** Add a completed activity from voice, manual control, or automation. */
    recordActivity(entry) {
      const activity = {
        id:
          entry.id ||
          `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ts: entry.ts || Date.now(),
        ...(unifiedRuns && entry.source === "automation" ? { runId: entry.id } : {}),
        name: entry.name || "系统操作",
        source: entry.source || "system",
        command: entry.command || "",
        context: entry.context || "",
        executed: Array.isArray(entry.executed) ? entry.executed : [],
        reply: entry.reply || "",
        success: entry.success !== false,
        dryRun: !!entry.dryRun,
      };
      this.history.unshift(activity);
      if (this.history.length > this.HISTORY_MAX)
        this.history.length = this.HISTORY_MAX;
      if (!(unifiedRuns && entry.source === "automation")) this.saveHistory();
      this.broadcast({ type: "activity", ...activity });
      return activity;
    },

    rulesByTrigger(trigger) {
      this.refreshDefinitions();
      if (!this.enabled || this.storageFault ||
        (config.perception?.enabled === false && ['vision','audio'].includes(trigger))) return [];
      return this.rules.filter(
        (r) =>
          this.mode(r).canEvaluate &&
          !r.policy &&
          (r.trigger === trigger || r.trigger === "both"),
      );
    },

    /**
     * Re-evaluates structured rules whenever household evidence changes. A
     * sustained timer prevents transient camera/sensor spikes from firing rules.
     */
    evaluatePolicy(policy) {
      return definitionService ? evaluateAutomationPolicy(policy, HomeState.snapshot()) : evaluatePolicy(policy, HomeState.snapshot());
    },
    assertPolicyEvidence(rule) {
      if (definitionService && !this.evaluatePolicy(rule.policy).matched)
        throw Object.assign(Error("条件已变化或依据已过期，本次不再执行"), { code: "AUTOMATION_EVIDENCE_STALE" });
    },
    evaluateSuggestions() {
      return this.handleStateEvent({ type: "automation.definition.saved", suggestionsOnly: true });
    },
    handleStateEvent(event) {
      this.refreshDefinitions();
      if (!event || typeof event.type !== 'string' || event.type.startsWith("rule.") || event.type.startsWith("command.")) return;
      const snapshot = HomeState.snapshot();
      const cancellationOnly = event.observationKind === 'snapshot' || event.type === 'device.state.observed';
      // Capture the initiating event before a sustained callback can outlive or
      // observe mutations to its input. Synthetic evaluations have no home cause.
      const homeEventId = !cancellationOnly && !event.suggestionsOnly ? homeEventReference(event.id) : undefined;
      const scope = event.suggestionsOnly === true ? null : cancellationOnly ?
        scopeForEvent(event,snapshot,{allowSnapshot:true}) : eventScope.accept(event,snapshot);
      if (!event.suggestionsOnly && !scope) return;
      for (const rule of this.rules.filter(item => item.policy &&
        (event.suggestionsOnly ? this.mode(item).mode === "suggest" : policyAffected(item.policy, scope, snapshot)))) {
        const key = `rule:condition:${rule.id}`;
        const result = this.evaluatePolicy(rule.policy);
        if (!result.matched) { evidenceEpochs.set(rule.id,(evidenceEpochs.get(rule.id)||0)+1);runtime.cancel(key); }
        if (cancellationOnly) continue;
        runtime.sustain(key, this.mode(rule).canEvaluate && result.matched,
          Math.max(0, Number(rule.policy.durationSec) || 0) * 1000,
          async current => {
            if (!current() || !this.rules.includes(rule) || !this.mode(rule).canEvaluate) return;
            const latest = this.evaluatePolicy(rule.policy);
            if (!latest.matched) { runtime.cancel(key); return; }
            const context = latest.results.map(item =>
              `${item.label || item.kind}（当前 ${item.actual}）`).join("；");
            await this.handleMatches([rule.id], context, homeEventId);
          });
      }
    },

    /** AI evidence shares the same runtime episode gate and dispatch guard. */
    updateMatches(trigger, matchedIds, context) {
      if (config.perception?.enabled === false && ['vision','audio'].includes(trigger)) return;
      const entered = runtime.entered(`rule:${trigger}`, matchedIds);
      if (entered.length)
        this.handleMatches(entered, context).catch(() => {});
    },

    // Build a prompt fragment listing rules to evaluate
    promptFragment(trigger) {
      const list = this.rulesByTrigger(trigger);
      if (list.length === 0) return "";
      const items = list.map((r, i) => `[${r.id}] ${r.condition}`).join("\n");
      return `\n\n请额外评估以下自动化规则条件是否满足（基于上述${trigger === "vision" ? "画面" : "声音"}），并在JSON中加入字段 "matched_rules": [规则ID列表]。如果都不满足，返回空数组。\n规则列表：\n${items}`;
    },

    // Process matched rule IDs from analysis result
    async handleMatches(matchedIds, context, causeEventId) {
      this.refreshDefinitions();
      if (this.storageFault || !this.enabled || !Array.isArray(matchedIds) || matchedIds.length === 0) return;
      definitionStore?.assertHealthy();
      const now = Date.now();
      for (const ruleId of matchedIds) {
        const rule = this.rules.find((r) => r.id === ruleId);
        if (!this.mode(rule).canEvaluate) continue;
        const correlationId = `rule-run-${now}-${rule.id}-${Math.random().toString(36).slice(2, 6)}`;
        const matched = HomeState.emit({
          type: "rule.matched",
          correlationId,
          ...(typeof causeEventId === 'string' ? {causationId:causeEventId} : {}),
          source: { adapter: "automation", sourceId: rule.id },
          occurredAt: now,
          confidence: 0.7,
          payload: {
            ruleId: rule.id,
            ruleName: rule.name,
            condition: rule.condition,
            context: String(context || "").slice(0, 200),
            evidence: currentAutomationEvidence(),
          },
        });
        const cooldownMs = (rule.cooldownSec || this.defaultCooldown) * 1000;
        const last = runtime.lastClaim(`rule:cooldown:${ruleId}`);
        if (!runtime.claim(`rule:cooldown:${ruleId}`, cooldownMs)) {
          const remainingSec = Math.round((cooldownMs - (now - last)) / 1000);
          console.log(
            `[Automation] Rule "${rule.name}" matched but in cooldown (${remainingSec}s remaining)`,
          );
          HomeState.emit({
            type: "rule.cooldown",
            correlationId,
            causationId: matched.id,
            source: { adapter: "automation", sourceId: rule.id },
            occurredAt: now,
            payload: { ruleId: rule.id, ruleName: rule.name, remainingSec },
          });
          continue;
        }
        await this._fireRule(rule, context, correlationId, matched.id, homeEventReference(causeEventId));
      }
    },

    assertDispatchable(rule) {
      definitionStore?.assertHealthy();
      if(!definitionService && definitionStore && definitionStore.read("rule").version!==this.definitionVersion)throw Error("自动化定义已更新，本次不再执行");
      if(!this.mode(rule).canExecute || !this.rules.includes(rule)) throw Error("自动化已变更或暂停，本次不再执行");
    },
    async trigger(id) {
      const rule = this.rules.find(item => item.id === id);
      if (!rule || !this.mode(rule).canEvaluate) throw Error("规则已停用或自动化已暂停");
      return this._fireRule(rule, "手动触发测试");
    },
    async dispatchRuleAction(rule,action,entity,current = () => true) {
      if (definitionService) action = { ...action, automationId: rule.automationId,
        definitionRevision: rule.aggregateRevision, authorizationRevision: rule.authorizationRevision, generation: rule.generation,
        evidenceGuard: () => this.assertPolicyEvidence(rule) };
      if (definitionService) this.assertPolicyEvidence(rule);
      if (!current()) throw Error("运行已停止，本次不再执行");
      this.assertDispatchable(rule);
      definitionService?.assertExecutable(rule.automationId, { generation: rule.generation, revision: rule.aggregateRevision, authorizationRevision: rule.authorizationRevision }, { ...action, entityId: entity.entity_id });
      return runtime.execute(action.correlationId, action, entity, executeServiceSafe, () => {
        if (!current()) return false;
        this.assertDispatchable(rule);
        definitionService?.assertExecutable(rule.automationId, { generation: rule.generation, revision: rule.aggregateRevision, authorizationRevision: rule.authorizationRevision }, { ...action, entityId: entity.entity_id });
        return true;
      });
    },
    async _fireRule(rule, context, correlationId, matchedEventId, homeEventId) {
      if (!this.mode(rule).canEvaluate) return null;
      const active = runtime.fence();
      const epoch = generation, evidenceEpoch=evidenceEpochs.get(rule.id)||0;
      const current = () => active() && epoch === generation && !stopped &&
        evidenceEpoch===(evidenceEpochs.get(rule.id)||0);
      const entry = {
        id:
          correlationId ||
          `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ruleId: rule.id,
        name: rule.name,
        ts: Date.now(),
        time: new Date().toLocaleTimeString("zh-CN"),
        condition: rule.condition,
        action: rule.action,
        context: (context || "").slice(0, 200),
        dryRun: this.mode(rule).mode !== "auto",
        executed: [],
        reply: "",
        success: false,
      };
      const begun = runtime.records().begin({ id: entry.id, episode: `rule:${entry.id}`,
        kind: "rule", definitionId: rule.automationId || rule.id, mode: entry.dryRun ? "suggest" : "auto",
        context: { ...(definitionService ? { definitionRevision: rule.aggregateRevision, authorizationRevision: rule.authorizationRevision, generation: rule.generation } : {}),
          ...(homeEventReference(homeEventId) ? { homeEventId } : {}) } });
      if (!begun.created) return begun.run;
      HomeState.emit({
        type: "rule.triggered",
        correlationId: entry.id,
        causationId: matchedEventId,
        source: { adapter: "automation", sourceId: rule.id },
        occurredAt: entry.ts,
        payload: {
          ruleId: rule.id,
          ruleName: rule.name,
          condition: rule.condition,
          action: rule.action,
          dryRun: this.mode(rule).mode !== "auto",
        },
      });
      console.log(
        `[Automation] 🔔 Rule "${rule.name}" fired (dryRun=${rule.dryRun})`,
      );
      this.broadcast({ type: "fired", ...entry });

      try {
        // Structured observation rules have already been evaluated against the
        // household state. Do not call the command model or resolve devices until
        // the founder explicitly disables dry-run mode.
        if (entry.dryRun && rule.policy) {
          entry.reply = `[观察模式·未执行] ${rule.action}`;
          entry.success = true;
        } else if (rule.policy?.actionTarget) {
          const target = rule.policy.actionTarget;
          const entity = await haRequest(
            "GET",
            `/api/states/${encodeURIComponent(target.entityId)}`,
          );
          const records = await this.dispatchRuleAction(rule,
            {
              source: "automation",
              automationId: rule.automationId || rule.id,
              domain: target.domain,
              service: target.service,
              params: target.params || {},
              correlationId: entry.id,
            },
            entity,
            current,
          );
          entry.executed.push(...records);
          entry.success =
            records.length > 0 &&
            records.every((record) => record.ok || (record.skipped && record.ok !== false));
          entry.reply = entry.success
            ? `${entity.attributes?.friendly_name || target.entityId}${records.every((record) => record.skipped) ? "已是目标状态" : records.every(record => record.verified === true || record.skipped) ? "已执行并验证" : "指令已受理，状态未验证"}`
            : `执行失败：${records.find((record) => !record.ok)?.error || "设备未达到目标状态"}`;
        } else {
          // Broadcast intent shortcut — rule action is literal "speak X" via Xiaoai.
          // Bypass home parser entirely so phrases like "小爱说『离电视远一点』" don't
          // get rejected as "not a device control command".
          const broadcast = tryBroadcastIntent(rule.action);
          if (broadcast.matched) {
            console.log(
              `[Broadcast] (rule "${rule.name}") "${rule.action}" → speak "${broadcast.text}" (${broadcast.reason})`,
            );
            entry.reply = broadcast.text;
            entry.executed.push({
              ok: true,
              broadcast: true,
              text: broadcast.text,
            });
            entry.success = true;
            if (entry.dryRun) {
              entry.reply = `[观察模式·未播报] ${broadcast.text}`;
            }
          } else {
            const parseResult = await processNLCommand(rule.action);
            entry.reply = parseResult.reply || "";
            if (entry.dryRun) {
              entry.success = true;
              entry.reply = `[观察模式·未执行] ${entry.reply}`;
            } else if (
              parseResult.understood &&
              parseResult.actions?.length > 0
            ) {
              const states = await haRequest("GET", "/api/states");
              for (const action of parseResult.actions) {
                action.correlationId = entry.id;
                const matches = states.filter((e) => {
                  const domain = e.entity_id.split(".")[0];
                  const name = e.attributes?.friendly_name || "";
                  return (
                    domain === action.domain &&
                    name.includes(action.target_keyword)
                  );
                });
                for (const entity of matches) {
                  try {
                    const recs = await this.dispatchRuleAction(rule, { ...action, source: "automation", automationId: rule.id }, entity, current);
                    for (const r of recs) entry.executed.push(r);
                  } catch (e) {
                    entry.blockedReason = e.code || "dispatch-failed";
                  }
                }
              }
              // Naturalize reply using LLM (grounded in actual records). Use rule
              // condition as the "user intent" hint so phrasing matches the trigger context.
              const ruleHint = rule.condition || rule.name || "自动化规则触发";
              entry.reply =
                (await naturalizeReply(entry.executed, ruleHint)) ||
                entry.reply ||
                "已执行";
              entry.success =
                entry.executed.length > 0 &&
                entry.executed.every((record) => record.ok || (record.skipped && record.ok !== false));
            } else {
              entry.reply = parseResult.reply || "未理解动作";
            }
          }
        }
      } catch (e) {
        entry.blockedReason = e.code || "dispatch-failed";
        entry.reply = `执行失败: ${e.message}`;
      }

      // Automatic replies carry the same grant/lifecycle fence through async fallbacks.
      if (entry.success && !entry.dryRun && entry.reply && !entry.blockedReason) {
        try {
          const guard = () => {
            if (!current()) return false;
            this.assertDispatchable(rule);
            return true;
          };
          if (!guard()) throw Error("自动化已停止或撤权");
          const spoken = await speakReply(entry.reply, "ruleTrigger", {
            origin: "automation", guard, awaitCompletion: true,
          });
          if (spoken?.ok === false && spoken.reason !== "disabled") {
            entry.blockedReason = "speech-not-confirmed";
            entry.reply = "播报未确认，请检查输出连接";
          }
        } catch {
          entry.blockedReason = "speech-revoked-or-failed";
          entry.reply = "播报已停止或未完成";
        }
      }
      if (entry.blockedReason) entry.success = false;

      HomeState.emit({
        type: entry.dryRun
          ? "rule.observed"
          : entry.success
            ? "rule.completed"
            : "rule.failed",
        correlationId: entry.id,
        source: { adapter: "automation", sourceId: rule.id },
        occurredAt: Date.now(),
        payload: {
          ruleId: rule.id,
          ruleName: rule.name,
          condition: rule.condition,
          action: rule.action,
          reply: entry.reply,
          executedCount: entry.executed.length,
          error: entry.success || entry.dryRun ? undefined : entry.reply,
        },
      });

      runtime.records().finish(entry.id, entry.dryRun ? "suggested" :
        entry.blockedReason === "target-conflict" ? "conflict" : entry.success ? "succeeded" : "failed",
        { reason: entry.blockedReason, presentation: { ...entry, source: "automation" } });
      this.recordActivity({ ...entry, source: "automation" });

      this.broadcast({ type: "completed", ...entry });
      return runtime.records().get(entry.id);
    },

    add(rule) {
      if (definitionService) throw Object.assign(Error("请在统一自动化中创建"), { statusCode: 410 });
      const r = {
        id:
          rule.id ||
          `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: rule.name || "未命名规则",
        trigger: ["vision", "audio", "both"].includes(rule.trigger)
          ? rule.trigger
          : "vision",
        condition: rule.condition || "",
        action: rule.action || "",
        cooldownSec: Number(rule.cooldownSec) || this.defaultCooldown,
        enabled: rule.enabled !== false,
        dryRun: rule.policy ? true : rule.dryRun !== false, // generated policies always start in observation mode
        ...(rule.policy ? { policy: rule.policy } : {}),
        ...(rule.explanation ? { explanation: rule.explanation } : {}),
        createdAt: rule.createdAt || new Date().toISOString(),
      };
      this.rules = this.rules.concat(r);
      this.save();
      return r;
    },

    update(id, patch) {
      if (definitionService) throw Object.assign(Error("请在统一自动化中编辑"), { statusCode: 410 });
      const idx = this.rules.findIndex((r) => r.id === id);
      if (idx === -1) return null;
      const current = this.rules[idx];
      if (
        patch.dryRun === false &&
        current.policy &&
        current.explanation?.requiresTargetConfirmation
      ) {
        throw new Error("存在多个候选设备，确认具体目标前不能授权自动执行");
      }
      this.rules = this.rules.map((rule,index)=>index===idx?{...rule,...patch,id}:rule);
      this.save();
      return this.rules[idx];
    },

    remove(id) {
      if (definitionService) throw Object.assign(Error("请在统一自动化中停用"), { statusCode: 410 });
      const idx = this.rules.findIndex((r) => r.id === id);
      if (idx === -1) return false;
      this.rules = this.rules.filter(rule=>rule.id!==id);
      runtime.cancel(`rule:condition:${id}`);
      runtime.cancel(`rule:cooldown:${id}`);
      this.save();
      return true;
    },

    broadcast(event) {
      const payload = `data: ${JSON.stringify(event)}\n\n`;
      for (const res of this.sseClients) {
        try {
          res.write(payload);
        } catch (e) {
          this.sseClients.delete(res);
        }
      }
    },
  };
  return AutomationEngine;
}
module.exports = { createAutomationEngine };
