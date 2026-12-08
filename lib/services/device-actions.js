const {coverSemanticsFor}=require('../cover-semantics');
const https = require("node:https");
const { verifyLightTarget } = require("../light-verification");

function createDeviceActions({ HomeState, TokenUsage, config, haRequest, getHaRealtime=()=>null, isCareReserved = () => false, assertAutomationWritable = () => {} }) {
  // Only records created by this executor may carry dispatch provenance.
  const coverDispatchEvidence=new WeakMap();
  function coverRegistryBinding(client,entityId){
    const registry=client?.registry,entry=registry?.entities?.find(e=>e?.entity_id===entityId);
    const device=registry?.devices?.find(d=>d?.id===entry?.device_id);
    return entry&&device?JSON.stringify([entry.device_id,entry.platform,entry.config_entry_id??null,device.model]):null;
  }
  // ============ Service execution with climate guard ============
  // Wraps haRequest service calls with safety net for climate devices.
  // Some climate integrations reject `climate.turn_on` with HTTP 400
  // when given hvac_mode/temperature params; the working path is two separate
  // calls: `set_hvac_mode` then optional `set_temperature`. We normalize all
  // climate "start cooling/heating" actions through this two-step path.

  // Conservative keyword → entity friendly_name matching.
  // Device control must require one continuous phrase. The former 2-character
  // fallback made "小米网关" match every device containing "小米", causing a
  // single spoken command to operate unrelated switches and indicator lights.
  function fuzzyKeywordMatch(name, keyword) {
    if (!keyword || !name) return false;
    if (name.includes(keyword)) return true;
    // Only remove conversational determiners. Product-name characters such as
    // "小" in "小米" are meaningful and must never be stripped.
    const stripped = keyword.replace(
      /^(那个|这个|这台|那台|这个设备|那个设备)/,
      "",
    );
    if (stripped && stripped !== keyword && name.includes(stripped))
      return true;
    return false;
  }

  async function executeServiceSafeRaw(action, entity) {
    let coverEvidence=null;
    const guardedHaRequest = (method, ...args) => {
      if (method === "POST") {
        action.automationGuard?.(); action.evidenceGuard?.();
        if(action.domain==='cover'&&['open_cover','close_cover'].includes(action.service)){
          const client=getHaRealtime(),semantics=coverSemanticsFor(entity.entity_id,client);
          const unresolved=Boolean(client&&(client.registryPending===true||client.status?.authenticated!==true));
          if(semantics?.kind==='airer'||unresolved)coverEvidence={client,registry:client?.registry,semantics,unresolved,binding:coverRegistryBinding(client,entity.entity_id)};
        }
      }
      return haRequest(method, ...args);
    };
    const out = [];
    const domain = action.domain;
    const service = action.service;
    const params = action.params || {};
    if (["entity_id", "entityId", "device_id", "deviceId", "area_id", "areaId", "floor_id", "target"].some(key => Object.hasOwn(params, key)))
      throw Object.assign(Error("Action target must be bound separately"), { code: "ACTION_TARGET_OVERRIDE" });
    const friendly = entity.attributes?.friendly_name || entity.entity_id;

    // === Idempotency gate: skip if the entity is already in the desired state ===
    const skipDecision = shouldSkipAction(action, entity);
    if (skipDecision.skip) {
      console.log(
        `[Action] ⏭ Skip ${entity.entity_id} → ${domain}.${service}: ${skipDecision.reason}`,
      );
      out.push({
        skipped: true,
        entity_id: entity.entity_id,
        friendly_name: friendly,
        domain,
        service,
        reason: skipDecision.reason,
        prevState: entity.state,
      });
      return out;
    }

    if (domain === "climate") {
      const isOff = entity.state === "off" || entity.state === "unavailable";
      const wantedMode = params.hvac_mode;
      const wantedTemp = params.temperature;
      const currentT = entity.attributes?.current_temperature;

      // Decide effective mode (explicit > inferred from temp delta > cool)
      let mode = wantedMode;
      if (!mode && (service === "set_temperature" || service === "turn_on")) {
        if (isOff) {
          if (typeof wantedTemp === "number" && typeof currentT === "number") {
            mode = wantedTemp < currentT ? "cool" : "heat";
          } else {
            mode = "cool";
          }
        }
      }

      // Path A: turn_off → direct call
      if (service === "turn_off") {
        try {
          await guardedHaRequest("POST", "/api/services/climate/turn_off", {
            entity_id: entity.entity_id,
          });
          out.push({
            ok: true,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "turn_off",
            prevState: entity.state,
          });
        } catch (e) {
          console.error("[Action] climate.turn_off failed:", e.message);
          out.push({
            ok: false,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "turn_off",
            error: e.message,
          });
        }
        return out;
      }

      // Path B: turn_on / set_temperature / set_hvac_mode → 2-step (set_hvac_mode + optional set_temperature)
      if (mode) {
        try {
          await guardedHaRequest("POST", "/api/services/climate/set_hvac_mode", {
            entity_id: entity.entity_id,
            hvac_mode: mode,
          });
          out.push({
            ok: true,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_hvac_mode",
            detail: mode,
            prevState: entity.state,
          });
          console.log(
            `[Action] climate ${entity.entity_id} → set_hvac_mode=${mode}`,
          );
        } catch (e) {
          console.error("[Action] climate.set_hvac_mode failed:", e.message);
          out.push({
            ok: false,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_hvac_mode",
            error: e.message,
          });
        }
      }
      if (typeof wantedTemp === "number") {
        try {
          await guardedHaRequest("POST", "/api/services/climate/set_temperature", {
            entity_id: entity.entity_id,
            temperature: wantedTemp,
          });
          out.push({
            ok: true,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_temperature",
            detail: `${wantedTemp}°`,
            prevState: entity.state,
          });
          console.log(
            `[Action] climate ${entity.entity_id} → set_temperature=${wantedTemp}°`,
          );
        } catch (e) {
          console.error("[Action] climate.set_temperature failed:", e.message);
          out.push({
            ok: false,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_temperature",
            error: e.message,
          });
        }
      }
      // Optional fan_mode passthrough
      if (params.fan_mode) {
        try {
          await guardedHaRequest("POST", "/api/services/climate/set_fan_mode", {
            entity_id: entity.entity_id,
            fan_mode: params.fan_mode,
          });
          out.push({
            ok: true,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_fan_mode",
            detail: params.fan_mode,
            prevState: entity.state,
          });
        } catch (e) {
          console.error("[Action] climate.set_fan_mode failed:", e.message);
          out.push({
            ok: false,
            entity_id: entity.entity_id,
            friendly_name: friendly,
            domain,
            service: "set_fan_mode",
            error: e.message,
          });
        }
      }
      return out;
    }

    // Non-climate domains: direct call
    try {
      await guardedHaRequest("POST", `/api/services/${domain}/${service}`, {
        ...params,
        entity_id: entity.entity_id,
      });
      const detail =
        params.brightness != null
          ? `亮度${Math.round((params.brightness / 255) * 100)}%`
          : params.brightness_pct != null
            ? `亮度${params.brightness_pct}%`
            : params.position != null
              ? `${params.position}%`
              : params.color_temp_kelvin != null
                ? `${params.color_temp_kelvin}K`
                : "";
      out.push({
        ok: true,
        entity_id: entity.entity_id,
        friendly_name: friendly,
        domain,
        service,
        detail,
        prevState: entity.state,
      });
    } catch (e) {
      console.error(
        `[Action] ${domain}.${service} on ${entity.entity_id} failed:`,
        e.message,
      );
      out.push({
        ok: false,
        entity_id: entity.entity_id,
        friendly_name: friendly,
        domain,
        service,
        error: e.message,
      });
    }
    if(coverEvidence)for(const record of out)if(record.ok)coverDispatchEvidence.set(record,coverEvidence);
    return out;
  }

  function actionReachedState(record, entity) {
    if (!record?.ok || !entity) return false;
    if (record.domain === "light")
      return verifyLightTarget(entity, {
        service: record.service,
        params: record.requestedParams || {},
      });
    const state = entity.state;
    const attrs = entity.attributes || {};
    if (record.service === "turn_on")
      return !["off", "unavailable", "unknown"].includes(state);
    if (record.service === "turn_off") return state === "off";
    if (record.domain === 'cover' && ['open_cover','close_cover'].includes(record.service)) {
      const client=getHaRealtime(),semantics=coverSemanticsFor(record.entity_id,client),dispatch=coverDispatchEvidence.get(record);
      if(dispatch?.unresolved)return null;
      if(dispatch&&(client!==dispatch.client||client?.registry!==dispatch.registry||
          coverRegistryBinding(client,record.entity_id)!==dispatch.binding||semantics?.source!=='ha-registry-miot-spec'||dispatch.semantics.source!=='ha-registry-miot-spec'||
          semantics.openPosition!==dispatch.semantics.openPosition||semantics.closePosition!==dispatch.semantics.closePosition))return null;
      if(semantics?.kind==='airer'){
        if(entity.entity_id!==record.entity_id||entity.available===false||entity.stateObservation?.status==='stale')return false;
        const endpoint=record.service==='open_cover'?semantics.openPosition:semantics.closePosition;
        if(endpoint===null)return null;
        return typeof attrs.current_position==='number'&&attrs.current_position===endpoint&&!['opening','closing','unknown','unavailable'].includes(state);
      }
    }
    if (record.service === "open_cover")
      return state === "open" || attrs.current_position === 100;
    if (record.service === "close_cover")
      return state === "closed" || attrs.current_position === 0;
    if (record.service === "set_hvac_mode") return state === record.detail;
    if (record.service === "set_temperature") {
      const target = Number(String(record.detail || "").replace("°", ""));
      return (
        Number.isFinite(target) &&
        Number.isFinite(Number(attrs.temperature)) &&
        Math.abs(Number(attrs.temperature) - target) < 0.5
      );
    }
    if (record.service === "set_fan_mode")
      return attrs.fan_mode === record.detail;
    // Some service domains have no immediate, deterministic state projection.
    // HA acceptance remains observable but is explicitly marked unverified.
    return null;
  }

  async function verifyActionRecord(record) {
    if (!record?.ok || !record.entity_id)
      return { verified: false, entity: null };
    const startedAt = Date.now();
    let attempts = 0;
    // Slow Zigbee/Wi-Fi devices often update HA after more than one second.
    // Polling is bounded and never re-sends the physical command.
    for (const delayMs of [250, 750, 1500, 2500]) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempts += 1;
      try {
        const entity = await haRequest(
          "GET",
          `/api/states/${encodeURIComponent(record.entity_id)}`,
        );
        const reached = actionReachedState(record, entity);
        HomeState.ingestHaStates([entity], Date.now());
        if (reached === true)
          return {
            verified: true,
            entity,
            attempts,
            elapsedMs: Date.now() - startedAt,
          };
        if (reached === null)
          return {
            verified: null,
            entity,
            attempts,
            elapsedMs: Date.now() - startedAt,
          };
      } catch {}
    }
    return {
      verified: false,
      entity: null,
      attempts,
      elapsedMs: Date.now() - startedAt,
    };
  }

  /**
   * Executes one entity action and records the complete request → dispatch →
   * verification lifecycle in the household event stream.
   */
  async function executeServiceSafe(action, entity) {
    if(action.source === "automation") assertAutomationWritable(action, entity);
    if (action.source === 'automation' && isCareReserved(entity.entity_id, action)) {
      HomeState.emit({type:'command.skipped',source:{adapter:'system',sourceId:'care-reservation'},correlationId:action.correlationId,payload:{entityId:entity.entity_id,reason:'care-reserved'}});
      return [{ok:false,skipped:true,verified:false,entity_id:entity.entity_id,domain:action.domain,service:action.service,reason:'此设备的自动控制由持续照顾计划管理'}];
    }
    const correlationId =
      action.correlationId ||
      `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const baseEvent = {
      correlationId,
      source: { adapter: "system", sourceId: "action-executor" },
      payload: {
        entityId: entity.entity_id,
        name: entity.attributes?.friendly_name || entity.entity_id,
        domain: action.domain,
        service: action.service,
        params: action.params || {},
        previousState: entity.state,
      },
    };
    const requested = HomeState.emit({
      ...baseEvent,
      type: "command.requested",
    });
    const records = await executeServiceSafeRaw(action, entity);
    for (const record of records) record.requestedParams = action.params || {};

    for (const record of records) {
      if (record.skipped) {
        HomeState.emit({
          ...baseEvent,
          type: "command.skipped",
          causationId: requested.id,
          payload: { ...baseEvent.payload, reason: record.reason },
        });
        continue;
      }
      if (!record.ok) {
        HomeState.emit({
          ...baseEvent,
          type: "command.failed",
          causationId: requested.id,
          payload: {
            ...baseEvent.payload,
            error: record.error || "dispatch failed",
          },
        });
        continue;
      }

      const dispatched = HomeState.emit({
        ...baseEvent,
        type: "command.dispatched",
        causationId: requested.id,
        payload: {
          ...baseEvent.payload,
          effectiveService: record.service,
          detail: record.detail || "",
        },
      });
      HomeState.emit({
        ...baseEvent,
        type: "command.verifying",
        causationId: dispatched.id,
        payload: { ...baseEvent.payload, effectiveService: record.service },
      });
      const verification = await verifyActionRecord(record);
      record.verified = verification.verified;
      if (verification.verified === false) {
        record.ok = false;
        record.error = "设备状态未达到目标";
        HomeState.emit({
          ...baseEvent,
          type: "command.failed",
          causationId: dispatched.id,
          payload: {
            ...baseEvent.payload,
            effectiveService: record.service,
            error: record.error,
            verificationAttempts: verification.attempts,
            verificationElapsedMs: verification.elapsedMs,
          },
        });
      } else {
        HomeState.emit({
          ...baseEvent,
          type:
            verification.verified === true
              ? "command.verified"
              : "command.accepted_unverified",
          causationId: dispatched.id,
          payload: {
            ...baseEvent.payload,
            effectiveService: record.service,
            verified: verification.verified,
            resultingState: verification.entity?.state,
            verificationAttempts: verification.attempts,
            verificationElapsedMs: verification.elapsedMs,
          },
        });
      }
    }
    return records;
  }

  // === Idempotency: predict whether an action would be a no-op given current state ===
  // Returns {skip: bool, reason: string}. Used by executeServiceSafe to short-circuit
  // unnecessary HA service calls (e.g., "关闭所有空调" when most are already off).
  function shouldSkipAction(action, entity) {
    const domain = action.domain;
    const service = action.service;
    const params = action.params || {};
    const state = entity.state;
    const attrs = entity.attributes || {};

    // Generic on/off domains: light / switch / fan / input_boolean
    if (["switch", "input_boolean"].includes(domain)) {
      if (
        service === "turn_off" &&
        (state === "off" || state === "unavailable")
      )
        return { skip: true, reason: "已关闭" };
      if (service === "turn_on" && state === "on")
        return { skip: true, reason: "已打开" };
    }
    if (domain === "fan") {
      if (
        service === "turn_off" &&
        (state === "off" || state === "unavailable")
      )
        return { skip: true, reason: "已关闭" };
      if (service === "turn_on" && state === "on") {
        // if user wants to change percentage/preset, do not skip
        if (params.percentage != null || params.preset_mode != null)
          return { skip: false };
        return { skip: true, reason: "已打开" };
      }
      if (
        service === "set_percentage" &&
        typeof params.percentage === "number" &&
        attrs.percentage === params.percentage
      )
        return { skip: true, reason: `档位已为 ${params.percentage}%` };
      if (
        service === "set_preset_mode" &&
        params.preset_mode != null &&
        attrs.preset_mode === params.preset_mode
      )
        return { skip: true, reason: `已是「${params.preset_mode}」` };
    }
    if (domain === "light") {
      // Light state reported by some Xiaomi gateway integrations can remain stale
      // after a physical/app-side change. HA turn_on/turn_off are idempotent, so
      // always send them instead of allowing cached state to suppress a real
      // automation action. Brightness/color operations already require a call.
      if (service === "turn_on" || service === "turn_off")
        return { skip: false };
    }

    // Climate integrations can expose a stale `off` state while the physical
    // appliance is still running. `turn_off` is itself idempotent, so an explicit
    // user shutdown must always be dispatched instead of trusting cached state.
    if (domain === "climate") {
      if (service === "turn_off") return { skip: false };
      if (
        service === "set_hvac_mode" &&
        params.hvac_mode != null &&
        state === params.hvac_mode
      )
        return { skip: true, reason: `已是 ${params.hvac_mode} 模式` };
      if (
        service === "set_temperature" &&
        typeof params.temperature === "number" &&
        typeof attrs.temperature === "number" &&
        Math.abs(attrs.temperature - params.temperature) < 0.5 &&
        state !== "off" &&
        (params.hvac_mode == null || state === params.hvac_mode)
      )
        return { skip: true, reason: `温度已为 ${params.temperature}°` };
      if (
        service === "set_fan_mode" &&
        params.fan_mode != null &&
        attrs.fan_mode === params.fan_mode
      )
        return { skip: true, reason: `风速已为 ${params.fan_mode}` };
      // Composite turn_on → if already on in same mode and (no temp specified or temp matches), skip
      if (service === "turn_on" && state !== "off" && state !== "unavailable") {
        const modeMatches =
          params.hvac_mode == null || state === params.hvac_mode;
        const tempMatches =
          params.temperature == null ||
          (typeof attrs.temperature === "number" &&
            Math.abs(attrs.temperature - params.temperature) < 0.5);
        const fanMatches =
          params.fan_mode == null || attrs.fan_mode === params.fan_mode;
        if (modeMatches && tempMatches && fanMatches)
          return { skip: true, reason: "已是该状态" };
      }
    }

    // Cover (curtains/blinds): position-based idempotency
    if (domain === "cover") {
      const pos = attrs.current_position;
      const client=getHaRealtime();
      if(client&&(client.registryPending===true||client.status?.authenticated!==true))return {skip:false};
      const semantics=coverSemanticsFor(entity.entity_id,client);
      const airer=semantics?.kind==='airer',openPosition=airer?semantics.openPosition:100,closePosition=airer?semantics.closePosition:0;
      const stopped=!['opening','closing','unknown','unavailable'].includes(state);
      if(airer&&(entity.available===false||entity.stateObservation?.status==='stale'||!stopped))return {skip:false};
      if (service === "open_cover" && openPosition!==null && pos === openPosition && (!airer||stopped))
        return { skip: true, reason: airer?'已收起':"已完全打开" };
      if (service === "close_cover" && closePosition!==null && pos === closePosition && (!airer||stopped))
        return { skip: true, reason: airer?'已降下':"已完全关闭" };
      if (
        service === "stop_cover" &&
        state !== "opening" &&
        state !== "closing"
      )
        return { skip: true, reason: "未在运动" };
      if (
        service === "set_cover_position" &&
        typeof params.position === "number" &&
        typeof pos === "number" &&
        Math.abs(pos - params.position) < 5
      )
        return { skip: true, reason: `位置已为 ${params.position}%` };
    }

    // Media player
    if (domain === "media_player") {
      if (
        service === "turn_off" &&
        ["off", "unavailable", "idle", "standby"].includes(state)
      )
        return { skip: true, reason: "已关闭" };
      if (service === "media_pause" && state === "paused")
        return { skip: true, reason: "已暂停" };
      if (service === "media_play" && state === "playing")
        return { skip: true, reason: "已在播放" };
    }

    return { skip: false };
  }

  // Build a natural-language reply from the executed[] array. Fact-based, no LLM.
  // Examples:
  //   - "已关闭主卧空调、客厅空调（餐厅空调已关闭）"
  //   - "已打开客厅吸顶灯（其他 3 盏灯保持原状态）"
  //   - "餐厅灯已是打开状态，未做更改"
  function summarizeExecuted(records) {
    if (!Array.isArray(records) || !records.length) return "";
    const ok = records.filter((r) => r.ok);
    const skipped = records.filter((r) => r.skipped);
    const failed = records.filter((r) => r.ok === false);

    // Collapse multi-step climate ops (set_hvac_mode + set_temperature on same entity) into one entry per device
    const dedupe = (arr) => {
      const seen = new Set();
      const result = [];
      for (const r of arr) {
        if (seen.has(r.entity_id)) continue;
        seen.add(r.entity_id);
        result.push(r);
      }
      return result;
    };

    // English→Chinese mode mappings (HA hvac_mode/fan_mode normalized values)
    const hvacZh = {
      heat: "制热",
      cool: "制冷",
      auto: "自动",
      dry: "除湿",
      fan_only: "送风",
      heat_cool: "自动",
      off: "关闭",
    };
    const fanZh = { auto: "自动", low: "低风", medium: "中风", high: "高风" };
    const zhDetail = (val, map) => {
      const raw = String(val || "").trim();
      return map[raw.toLowerCase()] || raw;
    };
    const verbOf = (r) => {
      if (r.service === "turn_on" || r.service === "open_cover") return "打开";
      if (r.service === "turn_off" || r.service === "close_cover")
        return "关闭";
      if (r.service === "set_temperature") return `调到${r.detail || ""}`;
      if (r.service === "set_hvac_mode")
        return `切到${zhDetail(r.detail, hvacZh)}`;
      if (r.service === "set_fan_mode")
        return `调到${zhDetail(r.detail, fanZh)}`;
      if (r.service === "set_cover_position") return `调到${r.detail || ""}`;
      return r.service;
    };

    const nameList = (arr, max = 3) => {
      const ns = arr.map((r) => r.friendly_name || r.entity_id);
      if (ns.length <= max) return ns.join("、");
      return ns.slice(0, max).join("、") + ` 等 ${ns.length} 个`;
    };

    const parts = [];
    if (ok.length) {
      // Group by verb
      const okDedup = dedupe(ok);
      const byVerb = new Map();
      for (const r of okDedup) {
        const v = verbOf(r);
        if (!byVerb.has(v)) byVerb.set(v, []);
        byVerb.get(v).push(r);
      }
      for (const [verb, items] of byVerb) {
        parts.push(
          items.length === 1
            ? `${nameList(items)}已${verb}`
            : `已${verb}${nameList(items)}`,
        );
      }
    }
    if (skipped.length) {
      const sd = dedupe(skipped);
      parts.push(`${nameList(sd)} ${sd[0].reason || "保持原状"}`);
    }
    if (failed.length) {
      const fd = dedupe(failed);
      parts.push(`${nameList(fd)} 执行失败`);
    }

    let text = parts.join("；");
    // Trim to <=60 chars for spoken output through Xiaoai (短播报体验)
    if (text.length > 60) text = text.slice(0, 58) + "…";
    return text;
  }

  // Natural-language reply: takes records + user's original query, asks an LLM to
  // produce a warm, conversational Chinese reply grounded in the actual records
  // (no hallucination). Falls back to the structured template on any failure.
  function naturalizeReply(records, userQuery) {
    return new Promise((resolve) => {
      const skeleton = summarizeExecuted(records) || "";
      const trySkeleton = () => resolve(skeleton);

      // Disable cases — return template directly
      if (!skeleton) return trySkeleton();
      if (!userQuery || !String(userQuery).trim()) return trySkeleton();
      // State-critical confirmations must be deterministic. An LLM must never
      // turn "空调已关闭" into an invented comfort claim such as "会凉快下来".
      const hasClimate = (records || []).some((r) => r.domain === "climate");
      const hasOffAction = (records || []).some((r) =>
        ["turn_off", "close_cover"].includes(r.service),
      );
      if (hasClimate || hasOffAction) return trySkeleton();
      const naturalCfg = config.voice?.naturalReply || {};
      if (naturalCfg.enabled === false) return trySkeleton();
      if (!config.ai?.apiKey || !config.ai?.baseUrl) return trySkeleton();

      const okList = (records || []).filter((r) => r.ok);
      const skippedList = (records || []).filter((r) => r.skipped);
      const failedList = (records || []).filter((r) => r.ok === false);

      // Compact records JSON for LLM prompt
      const factsJSON = JSON.stringify({
        ok: okList.map((r) => ({
          name: r.friendly_name || r.entity_id,
          action: r.service,
          detail: r.detail || null,
        })),
        skipped: skippedList.map((r) => ({
          name: r.friendly_name || r.entity_id,
          reason: r.reason || "已是该状态",
        })),
        failed: failedList.map((r) => ({
          name: r.friendly_name || r.entity_id,
          error: r.error || "未知错误",
        })),
        template: skeleton,
      });

      const model = naturalCfg.model || "qwen-turbo";
      const maxTokens = naturalCfg.maxTokens || 60;
      const timeoutMs = naturalCfg.timeoutMs || 4000;
      const systemPrompt =
        naturalCfg.systemPrompt ||
        "你是温暖贴心的家庭助手王管家。根据用户说的话和实际执行的家电操作，" +
          "用一句口语化中文回应用户（不超过30字）。要点：" +
          "1)如果用户表达情绪(冷/热/暗/吵)要轻柔照应；" +
          "2)绝不出现 heat/cool/light/switch 等英文，用 制热/制冷/灯/开关；" +
          "3)只能描述实际执行的设备，不能编造；" +
          '4)不要加"好的、收到、马上"开头；' +
          '5)直接说事实+情感，例如"主卧空调已为您打开制热，很快就会暖和起来"。';
      const userMsg = `用户说: "${String(userQuery).slice(0, 80)}"\n实际执行结果(JSON):\n${factsJSON}\n请用一句话自然回复用户。`;

      const payload = JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMsg },
        ],
        max_tokens: maxTokens,
        temperature: 0.6,
      });

      const apiUrl = new URL(config.ai.baseUrl);
      const usageContext = { endpoint: apiUrl.href, deployment: config.ai.deployment };
      const options = {
        hostname: apiUrl.hostname,
        port: apiUrl.port || 443,
        path: apiUrl.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.ai.apiKey}`,
          "Content-Length": Buffer.byteLength(payload),
        },
        timeout: timeoutMs,
      };

      let settled = false;
      const finish = (out) => {
        if (!settled) {
          settled = true;
          resolve(out);
        }
      };

      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            try {
              TokenUsage.recordFromResponse(model, "natural_reply", parsed, { ...usageContext, statusCode: res.statusCode });
            } catch {}
            let reply = parsed.choices?.[0]?.message?.content || "";
            reply = String(reply)
              .replace(/[\r\n]+/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            // Strip any quote wrapping
            reply = reply.replace(/^["「『""'']+|["」』""'']+$/g, "").trim();
            if (!reply || reply.length < 2) {
              console.warn("[NaturalReply] empty LLM, using template skeleton");
              return finish(skeleton);
            }
            // Safety guard: must not contain raw English HVAC tokens (defensive)
            if (/\b(heat|cool|fan_only|dry|auto)\b/i.test(reply)) {
              console.warn(
                "[NaturalReply] LLM emitted English token, using template",
              );
              return finish(skeleton);
            }
            if (reply.length > 60) reply = reply.slice(0, 58) + "…";
            console.log(
              `[NaturalReply] "${userQuery}" → "${reply}" (skeleton: "${skeleton}")`,
            );
            finish(reply);
          } catch (e) {
            console.warn(
              "[NaturalReply] parse error, using template:",
              e.message,
            );
            finish(skeleton);
          }
        });
      });
      req.on("error", (e) => {
        console.warn(
          "[NaturalReply] request error, using template:",
          e.message,
        );
        finish(skeleton);
      });
      req.on("timeout", () => {
        console.warn("[NaturalReply] timeout, using template");
        try {
          req.destroy();
        } catch {}
        finish(skeleton);
      });
      req.write(payload);
      req.end();
    });
  }

  return {
    fuzzyKeywordMatch,
    executeServiceSafeRaw,
    actionReachedState,
    verifyActionRecord,
    executeServiceSafe,
    shouldSkipAction,
    summarizeExecuted,
    naturalizeReply,
  };
}
module.exports = { createDeviceActions };
