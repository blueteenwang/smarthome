/** commands HTTP endpoints. Dependencies are supplied by the application composition root. */
function createCommandsRoutes({
  AutomationEngine,
  answerLocalHomeQuestion,
  answerVisualQuestion,
  chitchatLLM,
  config,
  executeServiceSafe,
  fuzzyKeywordMatch,
  haRequest,
  looksLikeCommand,
  naturalizeReply,
  processNLCommand,
  speakReply,
  tryBroadcastIntent,
}) {
  return [
    {
      name: "POST /api/command",
      matches: (req, pathname) =>
        pathname === "/api/command" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
          try {
            const { command } = JSON.parse(body);

            // Broadcast intent shortcut: user wants Xiaoai to literally speak some text.
            // Bypass home parser and QA fallback entirely — fastest, cheapest, correct.
            const broadcast = tryBroadcastIntent(command);
            if (broadcast.matched) {
              console.log(
                `[Broadcast] "${command}" → speak "${broadcast.text}" (${broadcast.reason})`,
              );
              speakReply(broadcast.text, "broadcast", { origin: "broadcast" });
              AutomationEngine.recordActivity({
                name: "手动播报",
                source: "manual",
                command,
                executed: [{ ok: true, broadcast: true, text: broadcast.text }],
                reply: broadcast.text,
                success: true,
              });
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  understood: true,
                  broadcast: true,
                  reply: broadcast.text,
                  source: "broadcast",
                }),
              );
              return;
            }

            const localQuestion = await answerLocalHomeQuestion(command);
            if (localQuestion) {
              if (localQuestion.reply)
                speakReply(localQuestion.reply, "qaCommand", { origin: "web" });
              AutomationEngine.recordActivity({
                name: "家庭历史问答",
                source: "manual",
                command,
                executed: [],
                reply: localQuestion.reply,
                success: !!localQuestion.ok,
              });
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ understood: true, ...localQuestion }));
              return;
            }

            const visualQuestion = await answerVisualQuestion(command);
            if (visualQuestion) {
              if (visualQuestion.reply)
                speakReply(visualQuestion.reply, "qaCommand", {
                  origin: "web",
                });
              AutomationEngine.recordActivity({
                name: "视觉问答",
                source: "manual",
                command,
                executed: [],
                reply: visualQuestion.reply,
                success: !!visualQuestion.ok,
              });
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ understood: true, ...visualQuestion }));
              return;
            }

            const result = await processNLCommand(command);

            // Execute actions if understood
            if (result.understood && result.actions?.length > 0) {
              const states = await haRequest("GET", "/api/states");
              const executed = [];
              let totalMatches = 0;

              for (const action of result.actions) {
                // Find matching entities (fuzzy)
                const matches = states.filter((e) => {
                  const domain = e.entity_id.split(".")[0];
                  const name = e.attributes?.friendly_name || "";
                  return (
                    domain === action.domain &&
                    fuzzyKeywordMatch(name, action.target_keyword || "")
                  );
                });
                totalMatches += matches.length;

                for (const entity of matches) {
                  const recs = await executeServiceSafe(action, entity);
                  executed.push(...recs);
                }
              }
              result.executed = executed;
              // Anti-hallucination guard + fact-based reply override.
              const okCount = executed.filter((r) => r.ok).length;
              const skippedCount = executed.filter((r) => r.skipped).length;
              if (totalMatches === 0) {
                result.reply = `没找到匹配「${result.actions[0].target_keyword || ""}」的设备，操作未执行`;
                result.understood = false;
              } else if (okCount === 0 && skippedCount === 0) {
                result.reply = `找到设备但执行失败，请检查设备状态`;
                result.understood = false;
              } else {
                // Replace LLM reply with natural-language summary grounded in actual records.
                const summary = await naturalizeReply(executed, command);
                if (summary) result.reply = summary;
              }
            } else if (
              !looksLikeCommand(command) &&
              config.voice?.qa?.enabled !== false
            ) {
              // Only genuinely conversational input may use the chat fallback.
              // A home-shaped command with no action must never receive an
              // invented “已打开/已关闭” answer from the general model.
              const qa =
                (await answerLocalHomeQuestion(command)) ||
                (await chitchatLLM(command));
              if (qa.reply) {
                result.reply = qa.reply;
                result.qaSource = qa.source;
              }
            } else {
              result.reply = result.reply || "没有找到可执行的设备，操作未执行";
              result.understood = false;
            }

            // Broadcast reply through Xiaoai speaker
            if (result.reply) {
              const eventType =
                result.executed && result.executed.length
                  ? "nlCommand"
                  : "qaCommand";
              speakReply(result.reply, eventType, { origin: "web" });
            }

            AutomationEngine.recordActivity({
              name: result.executed?.length ? "手动控制" : "知家问答",
              source: "manual",
              command,
              executed: result.executed || [],
              reply: result.reply || "",
              success: result.understood !== false,
            });

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
          } catch (e) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "POST /api/execute-suggestion",
      matches: (req, pathname) =>
        pathname === "/api/execute-suggestion" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
          try {
            const { action, domain } = JSON.parse(body);
            const result = await processNLCommand(action);
            if (result.understood && result.actions?.length > 0) {
              const states = await haRequest("GET", "/api/states");
              const executed = [];
              let totalMatches = 0;
              for (const a of result.actions) {
                const matches = states.filter((e) => {
                  const d = e.entity_id.split(".")[0];
                  const name = e.attributes?.friendly_name || "";
                  return (
                    d === a.domain &&
                    fuzzyKeywordMatch(name, a.target_keyword || "")
                  );
                });
                totalMatches += matches.length;
                for (const entity of matches) {
                  const recs = await executeServiceSafe(a, entity);
                  executed.push(...recs);
                }
              }
              result.executed = executed;
              const okCount = executed.filter((r) => r.ok).length;
              const skippedCount = executed.filter((r) => r.skipped).length;
              if (totalMatches === 0) {
                result.reply = `没找到匹配「${result.actions[0].target_keyword || ""}」的设备`;
                result.understood = false;
              } else if (okCount === 0 && skippedCount === 0) {
                result.reply = `找到设备但执行失败`;
                result.understood = false;
              } else {
                const summary = await naturalizeReply(executed, action);
                if (summary) result.reply = summary;
              }
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
          } catch (e) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
  ];
}

module.exports = { createCommandsRoutes };
