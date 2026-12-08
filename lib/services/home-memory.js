const fs = require("node:fs");

/** Read-only archive for unassigned legacy records; never a preference source. */
function createMemoryEngine({ MEMORY_PATH }) {
  const retired = () => {
    const error = new Error("旧版家庭记忆已只读；请在本人偏好中保存长期设置，在账号的照顾体验中反馈本次结果。");
    error.code = "legacy_memory_read_only";
    error.statusCode = 410;
    throw error;
  };
  return {
    data: { observations: [], feedback: [], preferences: [] },
    loadError: false,
    load() {
      this.loadError = false;
      try {
        if (fs.existsSync(MEMORY_PATH)) {
          const archive = JSON.parse(fs.readFileSync(MEMORY_PATH, "utf8"));
          if (!archive || typeof archive !== "object" || Array.isArray(archive)) throw new Error("invalid legacy archive");
          this.data = archive;
        } else this.data = { observations: [], feedback: [], preferences: [] };
      } catch (error) {
        this.loadError = true;
        console.warn("[Memory] legacy archive load failed:", error.message);
      }
    },
    save: retired,
    addFeedback: retired,
    removeFeedback: retired,
    // Kept inert for older embedded callers; HomeState owns new observations.
    recordObservation() { return false; },
    promptFragment() { return ""; },
    learnedCandidates() { return []; },
    export() {
      if (this.loadError) throw Object.assign(new Error("旧版记录读取失败，无法导出完整档案，请检查本机文件后重试。"), { code: "legacy_memory_unavailable", statusCode: 503 });
      return JSON.parse(JSON.stringify(this.data));
    },
    summary() {
      if (this.loadError) return { legacy: true, readOnly: true, status: "unavailable", error: "legacy_memory_unavailable", insights: ["旧版记录读取失败，请检查本机文件后重试。"], recent: [], feedback: [] };
      const observations = Array.isArray(this.data.observations) ? this.data.observations : [];
      const feedback = Array.isArray(this.data.feedback) ? this.data.feedback : [];
      return {
        legacy: true,
        readOnly: true,
        status: "available",
        observationCount: observations.length,
        feedbackCount: feedback.length,
        insights: ["旧版记录仅供查看与导出，不参与当前偏好或设备决策。"],
        recent: observations.slice(0, 12),
        feedback: feedback.slice(0, 12),
        preferencesUrl: "/preferences",
        exportUrl: "/api/memory/export",
      };
    },
  };
}
module.exports = { createMemoryEngine };
