/** Member enrollment is self-scoped; plan writes require an administrator. */
function createCareRoutes({ Care, authorizeUser = (req,principal) => Boolean(req.account?.memberId && req.account.id === principal.id && req.account.memberId === principal.memberId && req.account.role === principal.role && ['admin','member'].includes(req.account.role)) }) {
  const send = (res, code, data) => {
    res.writeHead(code, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  return [
    {
      name: "household care",
      matches: (req, p) => p.startsWith("/api/care/"),
      async handle(req, res, parsed) {
        const user = req.account && Object.freeze({...req.account}),
          p = parsed.pathname;
        const principal=Object.freeze({id:user?.id,memberId:user?.memberId,role:user?.role});
        const assertAuthorized=()=>{
          let allowed=false;
          try{const value=authorizeUser(req,principal);if(value&&typeof value.then==='function')value.catch?.(()=>{});allowed=value===true}catch{}
          if(!allowed)throw Object.assign(Error('当前成员会话已失效，请重新登录后重试'),{statusCode:403,status:403,code:'CARE_SESSION_EXPIRED'});
        };
        const wait=async operation=>{assertAuthorized();try{return await operation()}finally{assertAuthorized()}};
        const invoke=operation=>{assertAuthorized();return operation()};
        const reply=(code,data)=>{assertAuthorized();return send(res,code,data)};
        if (!user?.memberId || !['admin','member'].includes(user.role))return send(res,403,{error:'请使用家庭成员账号'});
        const memberPaths = [
          "/api/care/profile",
          "/api/care/sessions",
          "/api/care/enroll",
          "/api/care/identity/disable",
          "/api/care/confirm",
          "/api/care/identity/clear",
          "/api/care/identity/self",
          "/api/care/feedback",
          "/api/care/candidate",
        ];
        if (user.role !== "admin" && !memberPaths.includes(p))
          return send(res, 403, { error: "仅管理员可管理照顾计划" });
        try {
          assertAuthorized();
          if (req.method === "GET" && p === "/api/care/members")
            return reply( 200, Care.members(user));
          if (req.method === "GET" && p === "/api/care/context")
            return reply( 200, Care.context(user));
          if (req.method === "GET" && p === "/api/care/identity/self") {
            const query = parsed.query || {};
            if (Object.keys(query).length !== 1 || typeof query.spaceId !== "string" ||
                !query.spaceId || query.spaceId.length > 120 || /[\x00-\x1f\x7f]/.test(query.spaceId))
              return reply(400, {error: "请仅选择一个有效空间"});
            return reply(200, Care.selfContext(user, query.spaceId));
          }
          if (req.method === "GET" && p === "/api/care/profile")
            return reply( 200, Care.profile(user));
          if (req.method === "GET" && p === "/api/care/sessions") {
            const query = parsed.query || {};
            if (Object.keys(query).some(key => key !== "runId") ||
                (query.runId !== undefined && (typeof query.runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(query.runId))))
              return reply( 400, { error: "请提供一个有效运行编号", code: "CARE_RUN_ID_INVALID" });
            if (query.runId !== undefined) return reply( 200, { session: Care.session(user, query.runId) });
            return reply( 200, { sessions: Care.list(user).sessions });
          }
          if (req.method === "GET" && p === "/api/care/plans")
            return reply( 200, Care.list(user));
          if (req.method !== "POST")
            return reply( 404, { error: "接口不存在" });
          let size = 0;
          const chunks = [];
          const limit = p === "/api/care/enroll" ? 12 * 1024 * 1024 : 8192;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > limit) return reply( 413, { error: "提交内容过大" });
            chunks.push(chunk);
          }
          assertAuthorized();
          const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (p === "/api/care/profile")
            return reply( 200, invoke(()=>Care.rename(user, input.displayName)));
          if (p === "/api/care/enroll") {
            const pattern =
              input.kind === "face"
                ? /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/
                : /^data:audio\/(wav|x-wav);base64,([A-Za-z0-9+/=]+)$/;
            const match =
              typeof input.media === "string" && input.media.match(pattern);
            if (!match)
              throw Error("人脸需为JPG/PNG，声音需为16kHz单声道PCM WAV");
            return reply(
              200,
              await wait(()=>Care.enroll(user, {
                kind: input.kind,
                consent: input.consent,
                bytes: Buffer.from(match[2], "base64"),
                assertAuthorized,
              })),
            );
          }
          if (p === "/api/care/identity/disable")
            return reply(
              200,
              invoke(()=>Care.disableIdentity(user, input.kind, input.erase === true)),
            );
          if (["/api/care/confirm", "/api/care/identity/clear"].includes(p)) {
            if (!input || Array.isArray(input) || Object.keys(input).length !== 1 ||
                typeof input.spaceId !== "string" || !input.spaceId || input.spaceId.length > 120 ||
                /[\x00-\x1f\x7f]/.test(input.spaceId) || Object.keys(parsed.query || {}).length)
              return reply(400, {error: "请仅选择一个有效空间"});
            invoke(() => p === "/api/care/confirm"
              ? Care.confirm(user, input.spaceId) : Care.clearSpatialIdentity(user, input.spaceId));
            return reply(200, Care.selfContext(user, input.spaceId));
          }
          if (p === "/api/care/plans")
            return reply( 200, { plan: invoke(()=>Care.configure(user, input)) });
          if (p === "/api/care/archive")
            return reply( 200, invoke(()=>Care.archive(user, input.id)));
          if (p === "/api/care/pause")
            return reply( 200, invoke(()=>Care.pause(user, input.id)));
          if (p === "/api/care/feedback")
            return reply( 200, await wait(()=>Care.feedback(user, input, {assertAuthorized})));
          if (p === "/api/care/candidate")
            return reply( 200, await wait(()=>Care.candidate(user, input, {assertAuthorized})));
          return reply( 404, { error: "接口不存在" });
        } catch (e) {
          if(e.statusCode===403||e.status===403)return send(res,403,{error:'当前成员会话已失效，请重新登录后重试',code:'CARE_SESSION_EXPIRED'});
          if (e.statusCode === 410) return send(res, 410, {
            error: "请在统一自动化中管理，旧计划写入口已退出", automationsUrl: "/#automations", deviceAction: false,
          });
          const safe =
            /^(请|需|该|至少|仅|照顾|本人|个人|本地|样本|登记|模式|亮度|识别|计划|反馈|当前)/.test(
              e.message,
            )
              ? e.message
              : "请求未完成，请稍后重试";
          return send(res, [400, 403, 404, 503].includes(e.statusCode) ? e.statusCode : 400, { error: safe, ...(e.code ? { code: e.code } : {}) });
        }
      },
    },
  ];
}
module.exports = { createCareRoutes };
