const { answerDeviceStatusQuestion } = require("../device-status-qa");
const { answerHouseholdHistoryQuestion } = require("../home-history-qa");
const fs = require("node:fs");
const { inspectFrame } = require("../frame-quality");
const https = require("node:https");
const { isVisualQuestion } = require("../visual-question");
const { parseDeviceStatusQuestion } = require("../device-status-qa");

function createAssistant({
  HomeState,
  RuntimeStore,
  SNAPSHOT_PATH,
  SpatialEngine,
  TokenUsage,
  config,
  haRequest,
  checkFrameQuality = inspectFrame,
  getCaptureHealth = () => true,
}) {
  function currentCommandContext() {
    const household = HomeState.snapshot();
    const spatial = SpatialEngine.snapshot(household);
    const active = spatial.contexts.filter((item) =>
      ["entering", "active", "working", "dining", "watching"].includes(
        item.state,
      ),
    );
    if (active.length !== 1)
      return "\n\n【当前空间上下文】当前无法唯一确定用户所在空间；含糊指令必须询问房间，不得猜测。";
    const context = active[0];
    const space = household.spaces?.[context.spaceId] || {};
    const environment = Object.entries(space.environment || {})
      .map(([key, value]) => `${key}=${value.value}${value.unit || ""}`)
      .join("，");
    return `\n\n【当前空间上下文】可靠判断用户当前在${context.spaceName}，情境为${context.state}${environment ? `，环境：${environment}` : ""}。用户说“有点暗、太热、别这么亮、还是刚才那样”等含糊表达时，优先作用于该空间；如果状态 uncertain 或存在多个有人空间，必须询问，不能猜测。`;
  }

  function processNLCommand(command) {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify({
        model: config.ai.commandModel || "qwen-plus",
        messages: [
          {
            role: "system",
            content: `你是智能家居控制助手。用户会给你自然语言指令（包括带情绪/暗示的，如"太热""有点暗"），你需要将其转化为 Home Assistant API 调用。
可用设备域：light, cover, climate, switch, fan, vacuum
可用服务：turn_on, turn_off, open_cover, close_cover, set_temperature, set_hvac_mode

【关键规则 — 隐含意图与状态依赖】
1. climate（空调）特殊处理：
   - 用户说"太热/热/降温"→ 必须输出两个 actions：先 turn_on(hvac_mode='cool', temperature=24)，再可选 set_temperature(temperature=24)。仅 set_temperature 不会启动空调！
   - 用户说"太冷/冷/取暖/暖和点"→ turn_on(hvac_mode='heat', temperature=26)
   - 用户说"闷/通风"→ turn_on(hvac_mode='fan_only')
   - 用户说"调到 X 度"且未提开关 → turn_on(hvac_mode='cool', temperature=X)（默认制冷模式）
   - 仅当用户明说"关空调"才用 turn_off
2. light：用户说"暗/看不清/亮一点"→ turn_on；"刺眼/太亮"→ turn_off 或 turn_on(brightness 调低)
3. cover：用户说"开窗帘/拉开"→ open_cover；"关上/拉上"→ close_cover

请严格用 JSON 回复：
{
  "understood": bool,
  "actions": [{"domain","service","target_keyword","params"}],
  "reply": "对用户的简短自然语言回复（≤30字），口语化"
}

target_keyword 是设备名称中文关键词（如"客厅"），用于匹配 entity_id 的 friendly_name。
reply 要符合 actions 实际效果——如果你输出了 turn_on(cool)+set_temperature，就说"已为您打开客厅空调制冷至24度"。不要说没做的事。${currentCommandContext()}`,
          },
          {
            role: "user",
            content: command,
          },
        ],
        max_tokens: 400,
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
      };

      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const result = JSON.parse(data);
            TokenUsage.recordFromResponse(
              config.ai.commandModel || "qwen-plus",
              "nl_command",
              result,
              { ...usageContext, statusCode: res.statusCode },
            );
            const content = result.choices?.[0]?.message?.content || "";
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              resolve(JSON.parse(jsonMatch[0]));
            } else {
              resolve({ understood: false, reply: content, actions: [] });
            }
          } catch (e) {
            reject(e);
          }
        });
      });

      req.on("error", reject);
      req.write(payload);
      req.end();
    });
  }

  async function answerLocalHomeQuestion(command) {
    const text = String(command || "").trim();
    if (!text) return null;
    const householdAnswer = answerHouseholdHistoryQuestion({
      text,
      rooms: config.rooms || [],
      ledger: RuntimeStore,
      currentState: HomeState.snapshot(),
    });
    if (householdAnswer) return householdAnswer;
    const weatherZh = {
      clear: "晴",
      sunny: "晴",
      partlycloudy: "多云间晴",
      cloudy: "多云",
      fog: "有雾",
      rainy: "有雨",
      pouring: "大雨",
      lightning: "雷雨",
      lightning_rainy: "雷阵雨",
      snowy: "有雪",
      snowy_rainy: "雨夹雪",
      windy: "有风",
      windy_variant: "大风",
      hail: "冰雹",
      exceptional: "异常天气",
    };
    try {
      const deviceStatusQuery = parseDeviceStatusQuestion(
        text,
        config.rooms || [],
      );
      if (deviceStatusQuery) {
        const states = await haRequest("GET", "/api/states");
        return answerDeviceStatusQuestion({
          text,
          states,
          rooms: config.rooms || [],
        });
      }
      if (/(温度|几度|多少度)/.test(text)) {
        const states = await haRequest("GET", "/api/states");
        const room =
          (config.rooms || [])
            .map((r) => r.name)
            .find((name) => text.includes(name)) || "";
        const values = [];
        for (const entity of states) {
          const name = entity.attributes?.friendly_name || "";
          if (room && !name.includes(room)) continue;
          const domain = entity.entity_id?.split(".")[0];
          const current =
            domain === "climate"
              ? Number(entity.attributes?.current_temperature)
              : Number(entity.state);
          const isTemperature =
            domain === "climate" ||
            entity.attributes?.device_class === "temperature" ||
            entity.attributes?.unit_of_measurement === "°C" ||
            /温度/.test(name);
          if (
            isTemperature &&
            Number.isFinite(current) &&
            current > -30 &&
            current < 70
          )
            values.push({
              name,
              value: current,
              priority: domain === "climate" ? 2 : 1,
            });
        }
        values.sort((a, b) => b.priority - a.priority);
        if (values.length) {
          const value = Math.round(values[0].value * 10) / 10;
          return {
            ok: true,
            reply: `${room || "家里"}当前温度是${value}度。`,
            source: "home_assistant",
          };
        }
        return {
          ok: false,
          reply: `暂时没有读取到${room || "家里"}的温度传感器。`,
          source: "home_assistant",
        };
      }
      if (/(天气|下雨|气温|预报)/.test(text)) {
        const states = await haRequest("GET", "/api/states");
        const weather = states.find((e) => e.entity_id?.startsWith("weather."));
        if (!weather)
          return {
            ok: false,
            reply: "家庭中枢还没有配置天气服务。",
            source: "home_assistant",
          };
        const tomorrow = /(明天|明日)/.test(text);
        if (tomorrow) {
          try {
            const response = await haRequest(
              "POST",
              "/api/services/weather/get_forecasts?return_response",
              { entity_id: weather.entity_id, type: "daily" },
            );
            const forecasts =
              response?.service_response?.[weather.entity_id]?.forecast ||
              response?.[weather.entity_id]?.forecast ||
              [];
            const tomorrowDate = new Date(
              Date.now() + 86400000,
            ).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
            const f =
              forecasts.find((x) =>
                String(x.datetime || "").startsWith(tomorrowDate),
              ) ||
              forecasts[1] ||
              forecasts[0];
            if (f) {
              const condition =
                weatherZh[f.condition] || f.condition || "天气情况未知";
              const hi = Number.isFinite(Number(f.temperature))
                ? `，最高${Math.round(Number(f.temperature))}度`
                : "";
              const lo = Number.isFinite(Number(f.templow))
                ? `，最低${Math.round(Number(f.templow))}度`
                : "";
              const rain =
                Number(f.precipitation_probability) > 0
                  ? `，降雨概率${Math.round(Number(f.precipitation_probability))}%`
                  : "";
              return {
                ok: true,
                reply: `明天${condition}${hi}${lo}${rain}。`,
                source: "home_assistant",
              };
            }
          } catch (e) {
            console.error("[QA] weather forecast failed:", e.message);
          }
        }
        const a = weather.attributes || {},
          condition =
            weatherZh[weather.state] || weather.state || "天气情况未知";
        return {
          ok: true,
          reply: `现在${condition}，${Math.round(Number(a.temperature))}度，湿度${Math.round(Number(a.humidity))}%。`,
          source: "home_assistant",
        };
      }
    } catch (e) {
      console.error("[QA] local home question failed:", e.message);
    }
    return null;
  }

  async function answerVisualQuestion(command) {
      if (!isVisualQuestion(command)) return null;
      if (!fs.existsSync(SNAPSHOT_PATH)) {
        return {
          ok: false,
          reply: "当前没有可用的摄像头画面，暂时无法确认。",
          source: "visual_snapshot",
        };
      }
      let imageBase64, frame;
      let capturedAt;
      try {
        const stat = fs.statSync(SNAPSHOT_PATH);
        frame = fs.readFileSync(SNAPSHOT_PATH);
        imageBase64 = frame.toString("base64");
        capturedAt = stat.mtimeMs;
      } catch {
        return {
          ok: false,
          reply: "读取摄像头画面失败，暂时无法确认。",
          source: "visual_snapshot",
        };
      }

      if (Date.now() - capturedAt > 15000 || !getCaptureHealth() || !(await checkFrameQuality(frame))?.usable)
        return { ok: false, reply: "摄像头画面过期或质量异常，恢复后才能确认。", source: "visual_snapshot" };
    return new Promise((resolve) => {
      const prompt = `你是知家 家庭视觉问答助手。请只根据这张最新摄像头画面回答用户问题：“${String(command).slice(0, 120)}”。
规则：
1. 只描述画面中可见事实，不使用常识猜测，不虚构摄像头外的信息。
2. 如果看见目标，回答“当前画面中看到了……”并简述位置。
3. 如果没看见目标，只能回答“当前画面中没有看到……”，不得声称整个房间一定没有。
4. 如果画面不是用户询问的房间、目标被遮挡或画面不清晰，明确回答无法确认。
5. 不识别或猜测未录入人员身份，不执行任何设备操作。
6. 使用一句自然中文回答，不超过45字，不要 Markdown。`;
      const payload = JSON.stringify({
        model: config.ai.model || "qwen-vl-plus",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:image/jpeg;base64,${imageBase64}` },
              },
            ],
          },
        ],
        max_tokens: 100,
        temperature: 0.1,
      });
      const apiUrl = new URL(config.ai.baseUrl);
      const usageContext = { endpoint: apiUrl.href, deployment: config.ai.deployment };
      const req = https.request(
        {
          hostname: apiUrl.hostname,
          port: apiUrl.port || 443,
          path: apiUrl.pathname,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.ai.apiKey}`,
            "Content-Length": Buffer.byteLength(payload),
          },
          timeout: 12_000,
        },
        (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => {
            try {
              if (res.statusCode < 200 || res.statusCode >= 300)
                throw new Error(`HTTP ${res.statusCode}`);
              const parsed = JSON.parse(data);
              TokenUsage.recordFromResponse(
                config.ai.model || "qwen-vl-plus",
                "visual_qa",
                parsed,
                { ...usageContext, statusCode: res.statusCode },
              );
              const reply = String(parsed.choices?.[0]?.message?.content || "")
                .replace(/[\r\n]+/g, " ")
                .trim();
              if (!reply) throw new Error("empty reply");
              console.log(`[Visual QA] "${command}" → "${reply}"`);
              resolve({
                ok: true,
                reply,
                source: "visual_snapshot",
                capturedAt,
              });
            } catch (error) {
              console.error("[Visual QA] failed:", error.message);
              resolve({
                ok: false,
                reply: "视觉分析暂时失败，请稍后再问一次。",
                source: "visual_snapshot",
              });
            }
          });
        },
      );
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (error) => {
        console.error("[Visual QA] request failed:", error.message);
        resolve({
          ok: false,
          reply: "视觉分析暂时失败，请稍后再问一次。",
          source: "visual_snapshot",
        });
      });
      req.write(payload);
      req.end();
    });
  }

  function chitchatLLM(command, conversationMessages = []) {
    return new Promise((resolve) => {
      const qa = config.voice?.qa || {};
      if (qa.enabled === false)
        return resolve({ ok: false, reply: "", source: "disabled" });
      if (!command || !String(command).trim())
        return resolve({ ok: false, reply: "", source: "disabled" });

      const model = qa.model || "qwen-turbo";
      const maxTokens = qa.maxTokens || 80;
      const timeoutMs = qa.timeoutMs || 8000;
      const fallbackText = qa.fallbackText || "抱歉，这个问题我暂时帮不了。";
      const systemPrompt =
        qa.systemPrompt ||
        '你是家庭语音助手，请用一句话简短回答（≤30字）。不知道就说"这个我帮不了"。';

      const payload = JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content: `${systemPrompt}\n你正在与用户连续对话。可以结合最近对话理解“那卧室呢”“为什么”等追问，但不得虚构家庭状态或声称执行了设备操作。`,
          },
          ...conversationMessages.slice(-16),
          { role: "user", content: String(command) },
        ],
        max_tokens: maxTokens,
        temperature: 0.7,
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
              TokenUsage.recordFromResponse(model, "voice_qa", parsed, { ...usageContext, statusCode: res.statusCode });
            } catch {}
            let reply = parsed.choices?.[0]?.message?.content || "";
            reply = String(reply)
              .replace(/[\r\n]+/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (!reply) {
              console.error(
                "[QA] empty LLM reply, using fallback. raw:",
                data.slice(0, 200),
              );
              return finish({
                ok: false,
                reply: fallbackText,
                model,
                source: "fallback",
              });
            }
            console.log(`[QA] "${command}" → "${reply}"`);
            finish({ ok: true, reply, model, source: "llm" });
          } catch (e) {
            console.error(
              "[QA] parse error:",
              e.message,
              "raw:",
              data.slice(0, 200),
            );
            finish({
              ok: false,
              reply: fallbackText,
              model,
              source: "fallback",
            });
          }
        });
      });
      req.on("error", (e) => {
        console.error("[QA] request error:", e.message);
        finish({ ok: false, reply: fallbackText, model, source: "fallback" });
      });
      req.on("timeout", () => {
        console.error("[QA] timeout");
        try {
          req.destroy();
        } catch {}
        finish({ ok: false, reply: fallbackText, model, source: "fallback" });
      });
      req.write(payload);
      req.end();
    });
  }
  return {
    currentCommandContext,
    processNLCommand,
    answerLocalHomeQuestion,
    answerVisualQuestion,
    chitchatLLM,
  };
}
module.exports = { createAssistant };
