# V2 自动化聚合：唯一写入、授权与离线恢复

更新：2026-11-08。本文描述当前实现，不代表已完成真实家庭迁移或设备验收。P1 文件栅栏及停服备份约束继续适用，见 [AUTOMATION_STORAGE.md](AUTOMATION_STORAGE.md)。

## 权威对象与模块边界

V2 不再把 `kind + raw payload` 当可管理模型。每项自动化拥有一个 ID、一个定义修订和一种模式；`lighting`、`structured`、`legacy-text` 是内部策略类型。

- `lib/automation-aggregate-store.js` 在既有私有 `automation-store.sqlite` 内事务保存聚合、元数据、旧 ID 别名、请求回执及迁移检查点，不访问家庭配置文件或设备。
- `lib/automation-definition-service.js` 是唯一业务写入者，负责模式、固定动作、授权绑定、CAS 和失效规则。两个旧执行器仅消费 `project(kind)` 的只读投影。
- `lib/automation-definition-store.js` 保留数据库生命周期、P1 文件栅栏和离线迁移接口，通过 `aggregateStore()` 激活 V2。同一数据库继续使用进程独占锁。
- `lib/lifecycle/automation-runtime.js` 与共同执行边界继续负责调度、防重放、暂停、目标互斥、超时及人工接管。统一聚合不替代设备适配器的权限与状态验证。

V2 激活后，旧 `read(kind)`、`replace(kind)` 明确拒绝继续作为权威定义接口，不把旧原始数组偷偷代理成另一个 writer。普通配置保存不能重建 `config.automation.rules` 或 `household-care.json.plans`。身份资料、旧会话引用与独立记忆核心仍各有自己的数据责任，不迁入聚合定义。

当前对象主要字段：

| 字段 | 含义 |
| --- | --- |
| `id`、`revision` | 稳定聚合 ID、定义修订；编辑按当前修订比较提交 |
| `mode` | `off`、`suggest`、`auto`；模式本身不授予执行权 |
| `ownerMemberId` | 原照明 owner 或创建者；重新批准不改写 owner |
| `scope.spaceIds`、`scope.memberIds` | 明确空间与策略适用成员；不自动随新增账号扩张 |
| `policy.type/config` | 策略及其参数，不再保存第二份动作目标或授权范围 |
| `actions` | 固定实体、domain、service、params 及可选参数约束 |
| `preferenceUse` | 仅照明策略可用的个人偏好情境，不授予设备权限 |
| `authorization` | 独立授权修订、批准者、时间、绑定定义修订与 binding hash、有效/失效状态 |
| `constraints` | 冷却和既有目标保留边界；不是另一套模式 |
| `origin` | 迁入对象的旧 kind/ID，供历史兼容映射 |

完整 V1 原始载荷另存于私有迁移检查点，未知字段不被静默删除，也不继续作为 V2 执行权威。

## 策略、身份与实际动作

`structured` 与 `legacy-text` 是家庭事实规则，`scope.memberIds` 必须为空，不能使用 `preferenceUse`。它们不根据名单猜测当前是谁，也不把家庭事实评估包装为个人身份许可。需要当前成员身份、本人偏好及亮度范围的照明策略才使用显式成员集合。

当前照明能力只包括：在既有条件和可靠身份满足时，按已批准亮度约束开灯或调光。其 canonical action 是固定灯具的 `light.turn_on`，亮度百分比约束保存在 `parameterConstraints.brightness`，实际派发参数为 `brightness_pct`。**离开空间保持现状，不自动关灯。** 不能因为通用 LightingRunner 存在分支就增加 `turn_off` 授权。

当前结构化自动执行限固定 `light`、`switch`、`fan` 的 `turn_on/turn_off`，且只有一个动作。条件的 kind、operator、值类型、有限持续时间和置信阈值必须可验证。其他策略配置可以作为仅建议资料保留，不因此获得自动执行权。climate 等会由适配器转换为其他服务的动作尚不能据此取得自动授权。

`params` 不能包含 `entity_id/device_id/area_id/floor_id/label_id/target` 等重新路由目标的字段。实际 effect 必须匹配已批准实体、domain、service 和固定参数；亮度只能在所批准范围内变化。未知额外参数被拒绝。

## 授权、失效与停用

授权用 `authorization: {confirmed: true}` 与本次定义提交一并明确确认。服务端重新验证当前管理员、成员、空间和实体绑定，不能信任客户端自报的授权版本或 binding hash。

每次派发前的 `assertExecutable(id, versions, action)` 同时检查：聚合仍为 auto、授权有效、binding hash、定义修订、授权修订、数据库 generation，以及当前批准者仍有管理权、当前目录与范围仍有效。检查成功返回 true，否则抛错阻断；更换版本或批准者停用后，旧闭包不能继续派发。验证回调必须显式注入，缺省拒绝。

目标、成员、动作、参数范围、策略和约束变化使原授权失效；未重新明确批准时 auto 原子降为 suggest。名称变化不改变绑定内容，可保留等效授权并同步绑定到新定义修订，不伪造一次新批准。

停止使用一项自动化，可提交仅含 `mode: 'off'`、expectedRevision、requestId 的更新。纯停用不依赖已失联设备或已删除目录仍能通过范围检查；当前操作者仍必须是有效管理员。归档同样撤权并保留记录。已经存在的照明 reservation 不因关闭或归档而自动清除，但它不是对该灯具的永久锁：另一项经过当前明确批准的固定动作，可以在取得真实目标租约、且实际运行与定义/授权版本/generation 绑定均通过后使用同一灯具。最终设备边界验证这些条件，不能仅凭客户端提供 automationId 绕过保护。归档不会恢复另一项旧规则的 grant，也不能绕过未知结果隔离或人工接管。

共同暂停是运行闩锁，阻断所有自主评估、派发及自动播报，不是第四种可维护模式。照明按原安全边界在启动或共同暂停时持久撤销 auto grant、降为 suggest，恢复后须新的明确批准；其他策略恢复闩锁后仍只能使用原先有效且通过当前复核的授权。恢复不会重放旧请求，也不能恢复已失效的照明 grant。保留这些差异是保留既有安全约束，不能为了让模式字段表面一致而取消照明的重授权要求。

## 管理与重试接口

当前管理员入口为 `/api/automations`，不是第二份规则或照顾计划列表：

- GET 列表或 `/:id` 详情；GET `/options` 取当前目录。
- POST `/compile` 只生成待审阅草稿，不写定义或派发设备。
- POST 创建：`{requestId, draft, mode?, authorization?}`，默认 suggest。
- PUT/PATCH `/:id`：`{requestId, expectedRevision, draft或patch?, mode?, authorization?}`。
- DELETE `/:id`：`{requestId, expectedRevision}`，执行归档，不删除历史。

成功写入返回 `{definition, deviceAction:false}`。相同管理员/requestId、相同 JSON 操作重试返回首次回执，不重复创建或增加修订；对象键顺序不影响比较，数组内容或顺序改变仍属于不同提交。同 ID 换操作、目标、值或 expectedRevision 返回 409；过期定义修订也返回 409。应重新读取当前对象并让用户核对，不能自动覆盖。回执可能是较旧修订，收到重放成功后仍应刷新当前对象。

当前管理员权限在回执重放前仍会检查。网络错误不证明未提交，须保留原 requestId 和输入重试；不能换 requestId 连续新建。写入、定义修订、全局修订和回执同事务提交。真实存储故障回滚并使该实例停止继续工作；修复存储后重开，不能靠内存新状态继续执行。提交后的订阅通知异常不撤销已提交事务。

旧 `/api/rules` 创建/更新/删除、`/api/automation/toggle`、照顾计划写命令已退出正常 V2 管理；旧照明工作台 observe/feedback 写入口返回退出指引。历史读取及必要诊断不是新的定义 writer。本人照顾反馈入口为 `/account#care-experience`，共同运行历史为 `/#automations/history`；只有真实支持的运行类型才开放相应反馈能力。

## 迁移、别名和 generation

V2 激活在业务任务启动前进行。CLI `migrate` 仍负责 P1 文件导入与栅栏；正常新版启动调用 `aggregateStore()` 才完成 V2 激活。不要把尚未启动新版时 CLI 显示 schemaVersion 1 误认为资料丢失。

第一次 V2 激活在同一个数据库事务内：

1. 保存完整 V1 state 检查点。
2. 将每项定义映射到独立聚合 ID；`(originKind, originId)` 建立别名，因此 rule 和 lighting 的旧同名 ID 不碰撞。
3. 规则全局关闭只把相应 rule 映射为 off，不错误关闭照明。归档照明保持关闭；其他可观察对象为 suggest。
4. 所有迁入 auto 均不复用未知旧 grant，而降为 suggest 待核对；报告保留 imported、demoted 和原因计数。原有授权原文仍在检查点。
5. 提交 schemaVersion 2、generation 和修订，再允许执行器读取投影。

旧 plan/rule ID 仅用于兼容历史，canonical run 使用 automationId/definitionId，并保存定义、授权修订及 generation。旧 runId、反馈 ID 和原始证据不重写。代次变化、订阅刷新及执行前复核共同阻止旧任务回调跨版本生效，不能只依赖取消一个计时器。

## 离线安全回退

回退必须停止服务、等待在途操作结束，并使用既有离线备份工具保存整套私有数据。CLI 的本机端口与数据库锁检查只是额外保护，不能证明另一个目录或设备上的服务已停。所有以下路径均为示例，修订号必须使用本次 status 返回值。

```sh
node scripts/automation-storage.js status --config /path/to/private/config.json --data-dir /path/to/private/runtime
node scripts/automation-storage.js rollback --config /path/to/private/config.json --data-dir /path/to/private/runtime --service-stopped --expected-revision 12
```

当 status 为 schemaVersion 2，脚本选择 `rollbackAggregate(expectedRevision)`，而不是直接导出被冻结的 V1。它先同库事务保存当前完整 V2 档案、将**最新编辑和新增对象**映射为安全 V1 records、撤回旧端自动执行、把聚合标为 inactive 并递增 generation，再进入原有兼容文件多阶段回退。规则总执行关闭，照明只 observe；不重放待执行命令，不自动恢复旧授权。共同暂停或未知结果的锁不会被当作恢复执行的依据。

旧端不能完整表达的 V2 策略或扩展字段留在数据库私有检查点，旧端只获得关闭或仅观察的兼容投影；不能声称旧端已完整支持这些字段。回退不使用最初导入快照覆盖 P4 期间的修改，也不丢弃运行和不可变反馈账本。

回退中断时，status 在尚未完成期间继续报告 schemaVersion 2、原聚合 revision，并给出 sourceRevision/阶段。修复故障、确认仍已停服后，以该 status 的 revision 重试同一 rollback 命令，不能删除数据库、标记或检查点。完成后 phase 为 rolled-back；重复回退不改写旧版本后来产生的编辑。

恢复新版前再次停服，先查看 status，再用其 revision 执行：

```sh
node scripts/automation-storage.js remigrate --config /path/to/private/config.json --data-dir /path/to/private/runtime --service-stopped --expected-revision 12
```

重新迁移采用旧版本期间的最新资料；下一次 V2 激活使用新 generation，并按别名保留可识别对象的 canonical ID。此前 V2、原始 V1 及回退档案仍保留在同库私有检查点。所有自动执行仍须按当前合同重新核对授权。

## 现有证据与发布限制

相关合成自动测试覆盖聚合 CAS/幂等、ID 冲突、原始字段留档、权限签名、参数越界、代次与授权失效、失联目录仍可停用、存储故障回滚、未知 schema 拒绝，以及活跃 V2 和中断回退的真实 CLI 子进程。照明链验证了识别成员→本人偏好→canonical run→不可变反馈→三个独立会话候选→下次采用新偏好，建议态不调用设备；另外验证共同暂停与重新授权后的受限开灯。

这些测试只使用虚构目录、账号、灯具及临时数据库。没有读取真实配置、记忆或运行资料，没有向实际摄像头、设备或云模型请求。真实文件系统/容器升级和断电恢复、真实家庭只建议对照、实际设备与长期多人使用尚未由这些测试证明；不能据此宣布部署或产品全部验收完成。
