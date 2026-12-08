const { writeJsonAtomic } = require("../atomic-json");
function createUsageRoutes({ TokenUsage, config, CONFIG_PATH }) {
  const send = (res, code, data) => {
    res.writeHead(code, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  return [
    {
      name: "model usage and pricing",
      matches: (req, pathname) =>
        ["/api/usage", "/api/usage/pricing"].includes(pathname),
      async handle(req, res, parsedUrl) {
        if (req.account?.role !== "admin")
          return send(res, 403, { error: "仅管理员可查看家庭账单" });
        if (parsedUrl.pathname === "/api/usage" && req.method === "GET") {
          try {
            return send(
              res,
              200,
              TokenUsage.summary({
                month: parsedUrl.query?.month || "",
                deployment: parsedUrl.query?.deployment || "",
                page: parsedUrl.query?.page ?? 1,
                pageSize: parsedUrl.query?.pageSize ?? 100,
                snapshotId: parsedUrl.query?.snapshotId ?? null,
              }),
            );
          } catch {
            return send(res, 400, { error: "无法读取账单，请检查筛选条件" });
          }
        }
        if (
          parsedUrl.pathname !== "/api/usage/pricing" ||
          req.method !== "POST"
        )
          return send(res, 405, { error: "不支持的操作" });
        try {
          let body = "";
          for await (const chunk of req) {
            body += chunk;
            if (Buffer.byteLength(body) > 4096)
              return send(res, 413, { error: "请求过大" });
          }
          const { model, inputRate, outputRate } = JSON.parse(body);
          if (
            typeof model !== "string" ||
            !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model) ||
            [inputRate, outputRate].some(
              (v) =>
                typeof v !== "number" ||
                !Number.isFinite(v) ||
                v < 0 ||
                v > 100000,
            )
          )
            throw Error();
          const pricing = {
            ...(config.llmPricing || {}),
            [model]: { in: inputRate, out: outputRate },
          };
          const next = { ...config, llmPricing: pricing };
          writeJsonAtomic(CONFIG_PATH, next);
          config.llmPricing = pricing;
          return send(res, 200, { ok: true });
        } catch {
          return send(res, 400, {
            error: "保存失败，请检查模型名称、单价与配置文件写入权限",
          });
        }
      },
    },
  ];
}
module.exports = { createUsageRoutes };
