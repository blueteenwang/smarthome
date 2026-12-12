const {
  MODEL_LIMITS: PLAN_LIMITS,
  validateModelOutput,
} = require("../automation-learning-model");
const FAILURE = "model_learning_unavailable";
function resolvePlanModelSettings(input = {}) {
  let endpoint;
  try {
    endpoint = new URL(input.baseUrl);
  } catch {
    throw Object.assign(Error("模型服务尚未配置"), {
      attempted: false,
      code: FAILURE,
    });
  }
  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash ||
    endpoint.search
  )
    throw Object.assign(Error("模型服务地址无效"), {
      attempted: false,
      code: FAILURE,
    });
  const model = input.commandModel || input.model;
  if (
    typeof model !== "string" ||
    !model.trim() ||
    model.length > 128 ||
    /[\u0000-\u001f]/.test(model)
  )
    throw Object.assign(Error("指令模型尚未配置"), {
      attempted: false,
      code: FAILURE,
    });
  return {
    endpoint: endpoint.href,
    model,
    apiKey: typeof input.apiKey === "string" ? input.apiKey : "",
    deployment: ["local", "remote"].includes(input.deployment)
      ? input.deployment
      : "auto",
  };
}
async function requestAutomationLearningModel({
  settings,
  input,
  signal,
  request = fetch,
  timeoutMs = PLAN_LIMITS.timeoutMs,
  assertAuthorized = () => {},
  recordUsage,
}) {
  const config = resolvePlanModelSettings(settings),
    controller = new AbortController();
  if (signal?.aborted)
    throw Object.assign(Error("已取消生成建议"), {
      name: "AbortError",
      attempted: false,
    });
  const started = Date.now();
  const abort = () => controller.abort();
  const bounded = (operation) =>
    new Promise((resolve, reject) => {
      const cancelled = () =>
        reject(Object.assign(Error("cancelled"), { name: "AbortError" }));
      if (controller.signal.aborted) return cancelled();
      controller.signal.addEventListener("abort", cancelled, { once: true });
      Promise.resolve(operation)
        .then(resolve, reject)
        .finally(() =>
          controller.signal.removeEventListener("abort", cancelled),
        );
    });
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(
    abort,
    Math.max(10, Math.min(PLAN_LIMITS.timeoutMs, timeoutMs)),
  );
  const payload = {
    model: config.model,
    messages: [
      {
        role: "system",
        content:
          'Infer conservative light habits from supplied anonymized observations. Return only JSON {"proposals":[{"room":"room_1","device":"device_1","action":"turn_on","samples":["sample_1","sample_2","sample_3"],"luxThreshold":50,"durationSec":0,"cooldownSec":300,"hypothesis":"occupied_dark"}]}. Use only supplied aliases. Each proposal needs at least three consistent independent same-action samples across two days. turn_on requires occupied_dark and a lux threshold greater than every cited lux; turn_off requires hypothesis vacant for vacant samples or occupied_rest for occupied samples, and null luxThreshold. durationSec 0..3600, cooldownSec 1..86400, luxThreshold 1..500. No tools, scripts, extra fields, names or free text. Respect supplied confirmed memory; do not repeat retracted memory claims with matching action and settings. Empty proposals allowed. Thresholds are hypotheses, never observed facts.',
      },
      { role: "user", content: JSON.stringify(input) },
    ],
    max_tokens: PLAN_LIMITS.outputTokens,
    temperature: 0,
    response_format: { type: "json_object" },
    stream: false,
  };
  const body = JSON.stringify(payload),
    inputBytes = Buffer.byteLength(body);
  let attempted = false,
    statusCode = 0,
    usageResponse = null;
  try {
    if (inputBytes > PLAN_LIMITS.inputBytes)
      throw Object.assign(Error("匿名模型请求超过大小限制"), {
        attempted: false,
      });
    assertAuthorized();
    attempted = true;
    const response = await bounded(
      request(config.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.apiKey
            ? { Authorization: "Bearer " + config.apiKey }
            : {}),
        },
        body,
        signal: controller.signal,
        redirect: "error",
      }),
    );
    statusCode = response.status;
    assertAuthorized();
    if (
      !response.body ||
      typeof response.body[Symbol.asyncIterator] !== "function"
    )
      throw Error("invalid_model_body");
    const chunks = [];
    let size = 0;
    const iterator = response.body[Symbol.asyncIterator]();
    while (true) {
      const next = await bounded(iterator.next());
      assertAuthorized();
      if (next.done) break;
      const bytes = Buffer.from(next.value);
      size += bytes.length;
      if (size > PLAN_LIMITS.responseBytes) {
        controller.abort();
        throw Error("oversized_model_response");
      }
      chunks.push(bytes);
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    usageResponse = parsed?.usage ? { usage: parsed.usage } : null;
    if (
      !response.ok ||
      !Array.isArray(parsed?.choices) ||
      parsed.choices.length !== 1 ||
      parsed.choices[0]?.message?.tool_calls ||
      parsed.choices[0]?.message?.function_call ||
      parsed.choices[0]?.finish_reason === "length"
    )
      throw Error("invalid_model_result");
    const content = parsed.choices[0].message?.content;
    if (
      typeof content !== "string" ||
      Buffer.byteLength(content) > PLAN_LIMITS.responseBytes
    )
      throw Error("invalid_model_content");
    const selection = JSON.parse(content);
    validateModelOutput(selection, input);
    const outputTokens =
      parsed.usage?.completion_tokens ?? parsed.usage?.output_tokens;
    if (
      typeof outputTokens === "number" &&
      outputTokens > PLAN_LIMITS.outputTokens
    )
      throw Error("output_budget_exceeded");
    assertAuthorized();
    return { output: selection, usageResponse, statusCode, inputBytes, attempted };
  } catch (cause) {
    if (statusCode >= 200 && statusCode < 300) statusCode = 502;
    const failure = Object.assign(
      Error(
        controller.signal.aborted
          ? "模型候选选择已取消或超时"
          : "模型候选选择暂不可用",
      ),
      {
        code: FAILURE,
        attempted: attempted && cause.attempted !== false,
        statusCode: statusCode || 599,
        usageResponse,
        inputBytes,
      },
    );
    if (cause.status === 403 || cause.status === 409) {
      failure.status = cause.status;
      failure.message =
        cause.status === 403
          ? "当前管理员会话已失效"
          : "家庭依据已变化，请重新生成";
    }
    if (controller.signal.aborted) failure.name = "AbortError";
    throw failure;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    if (attempted && typeof recordUsage === "function") {
      try {
        recordUsage(config.model, "automation_learning", usageResponse, {
          endpoint: config.endpoint,
          deployment: config.deployment,
          statusCode: statusCode || 599,
          latencyMs: Math.max(0, Date.now() - started),
        });
      } catch {
        throw Object.assign(Error("用量记录暂不可用，本次不再请求模型"), {
          status: 503,
          code: "OBSERVATION_USAGE_UNAVAILABLE",
          attempted: true,
        });
      }
    }
  }
}
module.exports = { resolvePlanModelSettings, requestAutomationLearningModel };
