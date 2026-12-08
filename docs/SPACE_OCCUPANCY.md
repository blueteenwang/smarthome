# 空间占用与目标种类

空间的占用判断与“检测到人”分开表示。`occupancy.value` 保持 `occupied / vacant / unknown`，供现有保守时序使用；它不表示已确认人、成员身份或设备执行授权。

- 运动传感器只提供活动脉冲。新鲜活动和短期保留分别沿用 `motion-active / motion-held`，判断为占用时 `decision.status=activity_only`、`peopleConfirmed=false`、`targetKind=unknown-object`。文案说明活动来源可能是人、宠物或设备。
- 持续存在传感器（包括毫米波）只提供持续存在证据，不能单独证明是人。判断为占用时 `decision.status=presence_only`，同样不确认目标种类或身份。
- 只有摄像头明确结构化 `payload.targetKind=person` 的可靠正证据参与融合且空间最终为占用时，才输出 `peopleConfirmed=true`、`targetKind=person`。通用 `occupied`、来源名称或摄像头适配器本身不能代替人证据。
- 摄像头明确 `cat / dog` 时保留对应种类，仍不表示空间有人。扫地机器人运行是独立设备状态，不能直接取消摄像头人证据，也不能被当成人。
- 新字段同时位于占用结果及 `decision`；前端必须据此区分“活动”“持续存在”“人”“宠物”，不得把所有 `occupied` 翻译为“有人”。不存在可靠目标位置时，不生成假人形或坐标。

时序保持不变：运动新鲜窗口 30 秒、最多保留 90 秒；相同 ON 快照不续成新脉冲。存在信号按接收续期；OFF 必须持续 30 秒才形成离开判断，连续轮询不能重置等待起点。新正证据取消待离开判断。冲突、来源失效和过期保持未知，不把运动 OFF 当作无人。此修改不改变静坐保护、离开确认（H3）、手动身份和既有授权。

验证：`test/space-occupancy-target-kind.test.js` 覆盖运动/持续存在、明确摄像头人猫狗、低置信度、传感器伪目标种类、机器人运行不取消人、完整离开等待；既有 `presence-semantics` 与独立时序回归继续适用。
