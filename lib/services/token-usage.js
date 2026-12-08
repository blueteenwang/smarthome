const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function deploymentOf(endpoint, explicit) {
  if (["local", "remote"].includes(explicit)) return explicit;
  try {
    const host = new URL(endpoint).hostname
      .toLowerCase()
      .replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host === "::1" ||
      /^(127\.|10\.|192\.168\.|169\.254\.)/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^(fc|fd)[\da-f]{2}:/.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".lan") ||
      (!host.includes(".") && !host.includes(":"))
    )
      return "local";
    return "remote";
  } catch {
    return "unknown";
  }
}
function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function ratesFor(config, model) {
  const rate = config.llmPricing?.[model];
  return rate &&
    Number.isFinite(rate.in) &&
    rate.in >= 0 &&
    Number.isFinite(rate.out) &&
    rate.out >= 0
    ? { in: rate.in, out: rate.out }
    : null;
}

/** Explicit load; append-only metadata, no prompts, credentials or endpoint addresses. */
function createTokenUsage({ config, filePath, now = Date.now }) {
  let db;
  const startedAt = now();
  function load() {
    if (db) return;
    if (!filePath) throw Error("Usage storage path required");
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    db = new DatabaseSync(filePath);
    fs.chmodSync(filePath, 0o600);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS inference_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
        model TEXT NOT NULL, type TEXT NOT NULL, deployment TEXT NOT NULL,
        status TEXT NOT NULL, prompt INTEGER, completion INTEGER,
        cost REAL, input_rate REAL, output_rate REAL
      ); CREATE INDEX IF NOT EXISTS inference_usage_ts ON inference_usage(ts);`);
    const columns = db
      .prepare("PRAGMA table_info(inference_usage)")
      .all()
      .map((c) => c.name);
    for (const column of ["latency_ms", "frame_age_ms"]) {
      if (!columns.includes(column))
        db.exec(
          "ALTER TABLE inference_usage ADD COLUMN " + column + " INTEGER",
        );
    }
  }
  function record(model, type, prompt, completion, context = {}) {
    if (!db) throw Error("Usage storage not loaded");
    const deployment = deploymentOf(context.endpoint, context.deployment);
    const input = tokenCount(prompt),
      output = tokenCount(completion);
    const rate = deployment === "remote" ? ratesFor(config, model) : null;
    // Local means no API token charge; electricity/hardware are outside this ledger.
    const cost =
      deployment === "local"
        ? 0
        : rate && input !== null && output !== null
          ? (input * rate.in + output * rate.out) / 1000
          : null;
    db.prepare(
      "INSERT INTO inference_usage(ts,model,type,deployment,status,prompt,completion,cost,input_rate,output_rate,latency_ms,frame_age_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      now(),
      String(model || "unknown").slice(0, 128),
      String(type || "unknown").slice(0, 64),
      deployment,
      context.statusCode &&
        (context.statusCode < 200 || context.statusCode >= 300)
        ? "error"
        : "response",
      input,
      output,
      cost,
      rate?.in ?? null,
      rate?.out ?? null,
      tokenCount(context.latencyMs),
      tokenCount(Math.round(context.frameAgeMs)),
    );
  }
  function recordFromResponse(model, type, parsed, context = {}) {
    const usage = parsed?.usage || parsed?.output?.usage;
    record(
      model,
      type,
      usage?.prompt_tokens ??
        usage?.input_tokens ??
        usage?.input_token_count ??
        parsed?.prompt_eval_count,
      usage?.completion_tokens ??
        usage?.output_tokens ??
        usage?.output_token_count ??
        parsed?.eval_count,
      context,
    );
  }
  function summary({
    month = "",
    deployment = "",
    page = 1,
    pageSize = 100,
    snapshotId = null,
  } = {}) {
    if (!db) throw Error("Usage storage not loaded");
    const positiveInteger = (value, max, label) => {
      if (
        !/^[0-9]+$/.test(String(value)) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) < 1 ||
        Number(value) > max
      )
        throw Error(label + "无效");
      return Number(value);
    };
    page = positiveInteger(page, 10000000, "页码");
    pageSize = positiveInteger(pageSize, 200, "每页条数");
    if (snapshotId !== null && snapshotId !== undefined && snapshotId !== "") {
      if (String(snapshotId) === "0") snapshotId = 0;
      else
        snapshotId = positiveInteger(
          snapshotId,
          Number.MAX_SAFE_INTEGER,
          "账单快照",
        );
    } else
      snapshotId = db
        .prepare("SELECT COALESCE(MAX(id),0) AS id FROM inference_usage")
        .get().id;
    const clauses = ["id <= ?"],
      params = [snapshotId];
    if (month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw Error("请选择有效月份");
      const from = Date.parse(month + "-01T00:00:00Z");
      const next = new Date(from);
      next.setUTCMonth(next.getUTCMonth() + 1);
      clauses.push("ts >= ? AND ts < ?");
      params.push(from, next.getTime());
    }
    if (deployment) {
      if (!["local", "remote", "unknown"].includes(deployment))
        throw Error("请选择有效模型来源");
      clauses.push("deployment = ?");
      params.push(deployment);
    }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
    const fields = `COUNT(*) AS calls, COALESCE(SUM(prompt),0) AS promptTokens,
      COALESCE(SUM(completion),0) AS completionTokens,
      COALESCE(SUM(COALESCE(prompt,0)+COALESCE(completion,0)),0) AS totalTokens,
      COALESCE(SUM(cost),0) AS estimatedCostCNY,
      COALESCE(SUM(cost IS NULL),0) AS unpricedCalls,
      COALESCE(SUM(prompt IS NULL OR completion IS NULL),0) AS missingUsageCalls,
      COALESCE(SUM(status='error'),0) AS errorResponses,
      COUNT(latency_ms) AS latencySamples, AVG(latency_ms) AS averageLatencyMs, MAX(latency_ms) AS maxLatencyMs`;
    const total = db
      .prepare("SELECT " + fields + " FROM inference_usage" + where)
      .get(...params);
    const timedWhere =
      where + (clauses.length ? " AND " : " WHERE ") + "latency_ms IS NOT NULL";
    const percentile = (fraction) =>
      total.latencySamples
        ? db
            .prepare(
              "SELECT latency_ms AS value FROM inference_usage" +
                timedWhere +
                " ORDER BY latency_ms LIMIT 1 OFFSET ?",
            )
            .get(
              ...params,
              Math.max(0, Math.ceil(total.latencySamples * fraction) - 1),
            ).value
        : null;
    total.medianLatencyMs = percentile(0.5);
    total.p95LatencyMs = percentile(0.95);
    const byModel = db
      .prepare(
        "SELECT model,deployment," +
          fields +
          " FROM inference_usage" +
          where +
          " GROUP BY model,deployment ORDER BY calls DESC",
      )
      .all(...params);
    const byDeployment = db
      .prepare(
        "SELECT deployment," +
          fields +
          " FROM inference_usage" +
          where +
          " GROUP BY deployment",
      )
      .all(...params);
    const byType = db
      .prepare(
        "SELECT type," +
          fields +
          " FROM inference_usage" +
          where +
          " GROUP BY type ORDER BY calls DESC",
      )
      .all(...params);
    const bounds = db
      .prepare(
        "SELECT MIN(ts) AS first,MAX(ts) AS last FROM inference_usage" + where,
      )
      .get(...params);
    const trendGrain =
      !month && bounds.last - bounds.first > 93 * 86400000 ? "month" : "day";
    const trendFormat = trendGrain === "month" ? "%Y-%m" : "%Y-%m-%d";
    const trend = db
      .prepare(
        "SELECT strftime('" +
          trendFormat +
          "',ts/1000,'unixepoch') AS period,COUNT(*) AS calls,SUM(deployment='local') AS localCalls,SUM(deployment='remote') AS remoteCalls,SUM(deployment='unknown') AS unknownCalls,COALESCE(SUM(COALESCE(prompt,0)+COALESCE(completion,0)),0) AS tokens,COALESCE(SUM(cost),0) AS estimatedCostCNY,SUM(cost IS NULL) AS unpricedCalls,SUM(prompt IS NULL OR completion IS NULL) AS missingUsageCalls FROM inference_usage" +
          where +
          " GROUP BY period ORDER BY period",
      )
      .all(...params);
    const totalPages = Math.max(1, Math.ceil(total.calls / pageSize));
    page = Math.min(page, totalPages);
    const offset = (page - 1) * pageSize;
    const recent = db
      .prepare(
        "SELECT id,ts,model,type,deployment,status,prompt,completion,cost,input_rate AS inputRate,output_rate AS outputRate,latency_ms AS latencyMs,frame_age_ms AS frameAgeMs FROM inference_usage" +
          where +
          " ORDER BY id DESC LIMIT ? OFFSET ?",
      )
      .all(...params, pageSize, offset);
    return {
      trend,
      trendGrain,
      pagination: {
        page,
        pageSize,
        total: total.calls,
        totalPages,
        snapshotId,
        hasPrevious: page > 1,
        hasNext: page < totalPages,
        from: total.calls ? offset + 1 : 0,
        to: offset + recent.length,
      },
      ...total,
      totalCalls: total.calls,
      byModel,
      byDeployment,
      byType,
      recent,
      months: db
        .prepare(
          "SELECT DISTINCT strftime('%Y-%m',ts/1000,'unixepoch') AS month FROM inference_usage ORDER BY month DESC",
        )
        .all()
        .map((r) => r.month),
      since: db.prepare("SELECT MIN(ts) AS ts FROM inference_usage").get().ts,
      uptimeMs: now() - startedAt,
      month,
      deployment,
      timezone: "UTC",
      persistent: true,
      pricing: config.llmPricing || {},
      note: "费用为按调用时配置单价计算的人民币估算，不是供应商实扣账单。未配置单价或缺少用量的远程调用标为待计价；本地仅表示 API Token 费用为零，不含硬件与电费。月份按 UTC 划分。统计已接入记账的调用；部分通道也记录无响应或取消的失败尝试，用量可能未知。历史未记录的请求无法补算。",
    };
  }
  return {
    load,
    record,
    recordFromResponse,
    summary,
    close() {
      db?.close();
      db = null;
    },
  };
}
module.exports = { createTokenUsage, deploymentOf };
