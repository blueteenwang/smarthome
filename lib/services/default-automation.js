/** Seed the existing observation example; never grants device execution. */
function ensureDefaultAutomation(AutomationEngine) {
  if (
    !AutomationEngine.rules.some(
      (rule) => rule.id === "nova-study-dark-observation-v1",
    )
  ) {
    AutomationEngine.add({
      id: "nova-study-dark-observation-v1",
      name: "书房晚间进入且光线较暗",
      trigger: "vision",
      condition: "书房有人，并且光照低于 80 lx，持续 10 秒",
      action: "打开书房灯",
      cooldownSec: 300,
      enabled: true,
      policy: {
        schemaVersion: 1,
        logic: "all",
        durationSec: 10,
        confidenceThreshold: 0.65,
        conditions: [
          {
            kind: "occupancy",
            space: "书房",
            operator: "eq",
            value: "occupied",
            label: "书房有人",
          },
          {
            kind: "environment",
            space: "书房",
            metric: "illuminance",
            operator: "lt",
            value: 80,
            label: "书房光照低于 80 lx",
          },
        ],
        generatedFrom: "系统推荐的首个低风险观察场景",
      },
      explanation: {
        summary: "验证晚间进入书房时是否需要自动开灯",
        sources: ["书房人体感知", "书房光照传感器"],
        stability: ["条件持续 10 秒", "冷却 300 秒", "观察模式不执行设备"],
        action: "打开书房灯",
      },
    });
  }
}
module.exports = { ensureDefaultAutomation };
