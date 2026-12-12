# 系统架构与开发导航

### BACKGROUND-LEARNING · 持续授权与预算（2026-12-10）

原自动化页的学习建议增加后台学习状态、一次开启、暂停和预算调整。首次安装默认关闭；管理员明确开启一次后，后台以当前管理员的持续分析许可运行，退出网页不影响，不再逐次确认模型发送。它不是规则执行许可：仍只生成原候选和知识假设，具体规则须在原编辑器核对授权。单实例仅保留一个后台负责人，按有效账号/成员/管理员权限重检；身份、来源、布局、模型或其价格绑定实际改变会撤回许可，不能静默换范围或换账号继续发送。

有效模型证据包仍要求至少3个独立人工灯光操作、跨2个北京时间日期。每次后台分析另外要求至少3个此前未提交的有效事件；后续新事件可以同一天，跨天依据由整体情境包保留。模型传输优先最新12条每组证据，并保留较早日期支持，防止样本上限挤掉新增行为。完整账本证据检验与传输采样分开，旧确认结论不会仅因未进入最新12条而失效；同run的失效/不同provenance样本不能借用有效事件资格。

默认至少间隔6小时、每日最多2次尝试、每日60000个保守预留Token、按已配置价格估算人民币1元；界面只允许降低上限或延长间隔。自然日按北京时间计算。调整、重新开启、换账号/来源或进程重启不能清空当日用量与已承诺冷却。请求前在RuntimeLedger同一SQLite事务预留27848Token（最多24000输入字节、协议余量和1800输出），并按现有模型价格预留估算费用。未知结果、失败、取消或进程中断保留完整预留，不退回再发；同批已提交事件不自动重试，后续新批次遵守指数退避。此预留是保守估计而非供应商账单，实际用量仍进入原TokenUsage。远程模型缺少价格时拒绝后台分析，本地模型的API估算费为0，调用和Token上限仍有效。

短暂离线、重启连接尚未就绪和公共暂停会中止调用并等待，保留既有持续许可；恢复后重新核对真实绑定。每10秒检查及新样本到达时唤醒，在发出请求、响应和落库前重检授权。后台停止需先取消并等待在途任务，再关闭定义、用量及SQLite连接；application-control显式拥有进程停止/重启顺序。模块导入不注册定时器或监听器。费用、数据不足、等待连接和冷却在同一面板展示；即使HA暂不可用，仍能读取安全后台状态并暂停。

### MODEL-LEARNING / KNOWLEDGE-MEMORY · 大模型情境学习（2026-12-10）

本轮在原“自动化→学习建议”接入“大模型分析”，使用既有指令模型配置与用量记录，不新增模型配置页面。人工明确同意本次发送后，才将有界去标识行为摘要交给已配置模型；打开页面、设备状态变化、本地样本归档和重启都不自动调用模型。单次最长20秒、输入24KiB、响应16KiB、输出1800tokens，全局单任务及60秒冷却；取消、错误和用量记录失败不自动重试。测试只用合成样本和模型响应替身，未发送真实家庭行为。

本地层负责可信样本、独立事件去重与跨天依据，模型可以根据已提供的事实提出新的照度阈值、等待时间、冷却和有人/无人场景假设，非仅选择既有模板。仍限定单灯具空参数开关；有人时关灯只表达可能的灯光选择，不能推断真实休息、身份或活动。模型看不到真实空间/设备标识、名称、绝对日期、网络地址或画面；引用使用本次请求的别名。所有建议须引用至少3个独立事件、跨2天，并符合原设备与结构化规则能力；虚构引用、重复实际事件、跨空间、自由文本指令和工具调用拒绝。阈值与时序属于模型建议值，不标为已观察事实。

知识与记忆分层复用原事件账本：原始观察由HomeState/RuntimeLedger拥有；模型结论保存在同SQLite的household_learning_knowledge；确认/否定在原学习面板完成，以版本、证据、来源、布局和有效期隔离，修订保存在household_learning_revisions。查询可查看最近8个结构化版本；模型只读取当前有效的确认结论和已否定结论，不接收自由文本历史。确认是当前管理员对家庭结论的核对，不是个人偏好、其他成员意愿或自动执行许可。

后续模型分析实际检索这些记忆，结论被否定后，匹配该具体条件和时序的重复推断会被本地校验拒绝。分析期间事实或结论变化会拒绝旧结果并使相关旧模型建议失效；显式重新分析可恢复有效的新建议，旧审核不可复用。过期结论获得新依据后回到待确认，不自动续确认；撤回不被重分析抹除。来源、布局、权限改变和证据被删除时失效，历史不填补当前状态。

模型输出经过本地校验后，才进入原候选审核；确认学习结论与授权规则是两个独立动作。执行继续由原DefinitionService/AutomationEngine负责。已有授权规则的暂停、撤销和修改在原管理入口进行，学习反馈本身不暗中改写其权限。本轮未实现通用跨设备活动理解、电视情境推断、文档知识库导入、向量检索或后台持续模型学习。

### AUTO-LEARNING · 学习建议到现有自动化（2026-12-10）

入口为原自动化页的“学习建议”，审核复用原编辑器。首批只观察管理员在设备面板/3D控制面板对单个灯具进行的空参数开关：读取实际前态、提交原HA控制、独立回读实际后态，并在来源、布局、设备归属、会话和可靠占用一致时归档可信样本。失败、重复目标状态、自动化动作、未知来源旧命令、多目标、带亮度/颜色参数的操作不参与；学习失败不将成功控制改报失败。开灯后的照度提升不撤销开灯前暗光依据。

同一空间/灯具/动作至少3次独立操作、跨2个北京时间日期；30分钟内同方向操作仅计一次，快速反向操作排除。开灯要求当时占用且实测照度低于80lx；关灯要求可靠无人。80lx、无人持续120秒、冷却300秒为可调整模板默认，非拟合所得，不输出准确率或预测触发次数。首批不支持窗帘自动学习授权，沿用原执行层支持范围。样本检索限最近30天500条，候选生成限40项，缺失不补造。

候选在RuntimeLedger同一SQLite保存，发现模式本身不创建定义或执行设备。人工选择“仅建议”或明确勾选自动执行许可，先核对具体条件与动作，再确认保存。审核哈希绑定当前账号、来源、布局、候选版本、完整编辑稿和运行方式；改稿须重审。目标、空间与动作保留原学习范围，可调整名称、条件值、持续时间与冷却。授权由原AutomationDefinitionService.create完成，继续由原AutomationEngine与授权/回读执行，不增加第二个执行引擎。已有完全相同规则不重复推荐。已授权规则的模式和暂停/删除状态以原定义当前版本为准。

未处理候选可重新分析更新证据与版本；忽略后同来源/布局的相同候选不再反复弹出。保存中断持久化完整审核提交及幂等请求，刷新或重启不会自动授权；用户可核对未完成保存并再次确认原请求。查询与建议只在本机，不发送设备名称、样本或条件至GA。

明确限制：当前没有通用习惯预测、时段规律拟合、个体偏好推断或持续在线模型学习。直接灯光控制已连接原在途运行的人工接管仲裁；尚未实现“手动关灯后在本次占用期间持续禁止重新开灯”，不能将其作为完成能力。真实设备与三端浏览器验收独立于合成测试。

### 空间记忆与有依据的查询（2026-12-10）

在既有“空间动态”内提供“空间记忆”：当前状态、最近变化、按设备和时间范围查询，以及展开原始事件的安全摘要。时间范围支持最近30分钟、今天、昨天和自定义（最多31天）；类别为人员与存在、设备、环境。结果展示发生时间、接收时间、来源、有效期与证据引用，区分观察与推断。空记录不是无人证明，过期历史不补造当前状态。

沿用 RuntimeLedger 的 SQLite 事件与当前状态，不新建记忆数据库。历史查询通过管理员成员身份、HA来源、已保存布局和注册表空间映射核对；请求读取前后重检边界。设备筛选在数据库限额前执行，分页游标绑定账号、来源、布局、时间窗和筛选条件。旧记录缺失模型版本或接收时间时不回填。新事件记录布局版本，模型投影增加可空版本列并兼容已有数据库。

摄像头只归档现有检测的有界数量、检出/定位有效性元数据，不保存画面、框、坐标或新增采集；来源版本或注册表不符时拒绝归档。未检出不等于无人，按需检测间隙不表示持续不存在。查询不会调用模型、派发设备指令或把家庭内容发送到产品统计。

### ALL-ON-LIGHT-FIELDS：不遗漏已开灯的光斑（2026-12-06）

RoomLighting保留原3/6个光斑槽位和1/2个GPU灯。超出优先槽位的源合并到最后一个网格，按原房间/受光面裁剪并烘焙世界变换，每个发光点保留独立能量、颜色、身份和开关回读。重点空间只影响优先展示，不删除其余回路的基础贡献。合并网格按源/几何/变换缓存，颜色与能量独立更新；静止时不重建，隐藏房间的光斑撤回，室内可见集合变化只置脏，不逐帧重扫受光材料。超密灯位采用自适应细分及已裁剪三角形预算，不以再次删除弱灯来降低开销。

### CAMERA-DINING-RECOVERY：检出与定位分离（2026-12-06）

视角守卫保留原有尺寸与广泛变化检查，检测前景只参与有界排除；昼夜边缘增减仅在足量同位置、同方向且跨区域的固定背景匹配时认可。失效后重新检查原来源与原几何绑定的参考，连续3个新鲜不同帧正向匹配才恢复；不重写参考、不延续失效区间旧坐标。未知、遮挡或弱比较重置恢复计数。二维框和人数可在定位失效时独立显示，仍遵循原帧和时效，不改变占用事实或执行权限。

### PERSON-POSTURE：本地身体姿态（2026-12-06）

原本地检测适配器将同一JPEG交给 `local-body-posture`，macOS可用时以Vision身体关键点保守区分站立、坐姿和躺姿。关键点只在内存用于匹配原人物框，不保存或输出像素与骨架；不支持、超时、遮挡或低置信返回未知，保留原人数与位置链路。姿态证据绑定原帧且最多3秒，不延续定位/身份时效、不启动额外采集或授予控制。3D同一人物网格有限形变，标签独立，两个渲染调度入口均在过渡结束休眠；减少动态偏好立即切换。


### CARE-CYCLE-V1：可信判断到照顾闭环（2026-12-04）

在已有H0/H1/PlanHandoff上增加可持久化的照顾判断、目标、证据快照和有限工作流描述。判断明确act/hold/gather-evidence/blocked，步骤固定observe/assess/delegate-authorized/verify；描述始终executable:false，不能生成授权或自由HA服务。首个动作适配仍为原有照明边界；模型选择协议、感知开关、执行范围和个人记忆权限保持。

`care-cycle-store`复用RuntimeLedger同一连接，保存当前循环与追加修订，账号/成员/来源/房间隔离；CAS、幂等和授权绑定防止旧计划冒充新计划。计划被新上下文替代时，未提交记录标replan-required；submitted/verifying/uncertain不被覆盖或重试。重启将未提交转重规划、在途转不确定，不恢复收据或设备队列。未解决提交记录不因常规历史保留期自动清除。

`household-care-cycle`包装原PlanHandoff，只向原授权运行者移交，执行前后重检主体、来源、布局和暂停。已验证结论严格匹配原run的harnessPlanId/contextId、canonical空间、设备、成员、定义/授权代次和亮度；只有设备回读成功，不能声称舒适度或用户满意。超时无runId时，按成员有界检索最近100条原运行，时间/完整provenance/目标/版本/亮度唯一匹配才补齐结果；不充分或多匹配保留不确定，无自动设备重试。

现有HomeState订阅仅使循环重核/失效、核对原运行结果，不新增后台模型或设备派发。启动与订阅在`lifecycle/household-events`显式组装并释放；原Runtime仍拥有设备仲裁、暂停和人工接管。`GET /api/home3d/care-cycles?roomId=...`只读当前管理员成员本人的明确空间，响应最多24KiB并报告省略数量。原“行动建议”显示目标/证据/步骤/停止与验证条件及照顾记录；已打开且可见时，相关语义变化可节流生成新的本地观察计划，不触发模型或自动执行。无新菜单或授权配置。


### LOCAL-HOUSEHOLD-KNOWLEDGE：本地结构化家庭上下文（2026-12-04）

复用RuntimeLedger同一SQLite连接；不新增数据库进程。`household-state-index`将当前设备/空间/环境/活动投影到`household_current_records`，HomeState事件与索引通过同一SQLite保存点提交。它是可丢弃的只读索引，兼容JSON仍由HomeState拥有；JSON与SQLite不构成跨文件事务。新事件由HomeState写入当前`sourceScope`，旧记录不追溯补造来源。

`household-knowledge-store`保存按来源/空间索引的模型投影、版本化情境判断、证据关系和观察任务；判断与任务绑定模型版本，过期、来源不符、证据删除或模型改变不作为有效依据。占用由既有融合核心负责；新层仅解释其依据，不建立第二个占用融合或身份服务。个人记忆、成员资料、定义/许可和执行仍由原模块拥有。

`household-knowledge`服务在H0读取时按明确canonical空间生成受限投影。`packet.localKnowledge`最多4KiB，H0整包仍最多16KiB，包含脱敏但保留语义值的观察历史、情境判断、不可执行观察任务、缺项与裁剪说明。未知或过期立即撤回旧解释；冲突解除关闭等待任务。默认仍限当前明确空间，不把它描述为已完成全屋跨房间身份传播或通用自主多步规划。现有“理解依据”沿同一请求展示这些信息。

`camera-household-observations`仅订阅已存在的本地检测快照，归档数量元数据；不保存像素、姓名、坐标或特征，不创建观看租约、不改变感知开关、不额外采集。零检出不等于无人。稳定数量每15秒最多归档一次，新鲜画面效期3秒，记录用作有时限历史而非持续人员定位；该事件不在既有自动执行触发白名单内。


### 洗烘选择控制

`lib/routes/ha-select.js` 在通用 HA 服务透传前处理 select：单目标/固定服务/当前选项校验，沿用管理员重检并校验 HA 连接连续性；目录与事实流只投影安全有界 options。前端设备模型按 state 回读，设备集中面板复用共享控制，不新增另一套执行状态。


### 3D 本地昼夜环境

`scene.mjs` 内部 `daylightProfile` 只计算本地时钟示意因子；`setDaylightMode` 与分钟级 `updateDaylight` 调整现有半球光、太阳光、补光及环境强度，不重建 PMREM，不改变 HA 照明通道和曝光。既有渲染循环触发低频检查，模式/光强变化才标记重绘与阴影更新。


更新：2026-11-30。本文描述当前本地开发代码，不表示这些修改已提交、推送或完成正式发布验收。版本进展见 [ROADMAP.md](ROADMAP.md)，实际验证与限制见 [QUALITY_REVIEW.md](QUALITY_REVIEW.md)。

## 1. 系统边界与数据所有权

产品以家庭上下文为中心：接收设备与人的观察，保存可追溯事实，结合空间模型和已确认偏好，在明确授权内评估、执行并回读结果。3D Home 是家的空间模型与操作视图，摄像头、照片、语音和 HA 是不同来源，不能互相冒充已确认事实。

默认运行一个 Node.js 应用进程、一个部署单元；媒体采集和可选本地身份识别会使用受管理的子进程。后端使用 CommonJS，浏览器使用原生脚本和 ES modules，开发启动为 `npm start`，没有前端打包步骤。Node.js 版本要求以 [package.json](../package.json) 为准。独立记忆核心默认内嵌，不要求用户额外部署记忆服务。

| 数据 | 唯一所有者 | 不能替代的职责 |
| --- | --- | --- |
| 空间结构、米制轮廓、人工摆放、家具与设备外观 | `home-layout-model.js`、`services/home-layout-store.js` | 画布位置不是 HA 归属或设备执行许可 |
| 当前家庭事实、来源、新鲜度与变化事件 | `lib/home-state.js`、`lib/runtime-ledger.js` | 图像推断不是设备回读；缓存不是永久有效状态 |
| HA 逻辑空间与来源核对 | `lib/spatial-intelligence.js`、`services/ha-space-reconciliation.js` | 相同名称或实体标识不能证明来源与物理空间相同 |
| 自动化定义、作用域和许可 | `lib/automation-definition-service.js`、`lib/automation-aggregate-store.js` | 评估器、旧兼容 API 和页面不能另建定义写入源 |
| 共同运行、目标仲裁、暂停和不可变反馈 | `lib/automation-run-store.js`、`lib/automation-execution.js` | HA 已受理不等于全动作验证成功 |
| 个人偏好、候选与版本 | 独立 `vendor/memory-core/`，应用适配为 `lib/personal-memory.js` | 家庭账本和身份资料不迁入通用记忆；学习候选不自动批准 |
| 账号、成员同意及本地识别特征 | `lib/accounts.js`、`services/member-identity.js`、`services/local-biometrics.js` | 识别结果不授予登录或设备权限 |

表中 `services/` 均指 `lib/services/`。`lib/household-context.js` 只读联合布局、目录和动态事实，经 `GET /api/home3d/context` 输出，不是另一套状态存储。旧 `family-world-model` 负责参考布置核对，不承担实时事实写入。

```mermaid
flowchart LR
  HA[Home Assistant REST / WebSocket] --> Ingress[来源核对与事实接入]
  Media[摄像头 / 语音 / 本地身份] --> Ingress
  Ingress --> Facts[HomeState + 事件账本]
  Layout[HomeLayout 空间与布置] --> Context[只读家庭上下文]
  Facts --> Context
  Memory[独立记忆核心中的确认偏好] --> Eval[共同运行机制 + 领域评估器]
  Context --> Eval
  Defs[统一定义 / 范围 / 许可] --> Eval
  Eval --> Guard[最终授权复核 / 仲裁 / 手动接管]
  Guard --> HA
  HA --> Readback[状态回读与运行结果]
  Readback --> Facts
  Readback --> Feedback[用户反馈与候选审核]
  Feedback --> Memory
  Context --> UI[家庭总览 / 3D / 照片与视频视图]
```

## 2. 依赖方向、启动与 HTTP 权限

[server.js](../server.js) 是组装入口：解析运行路径和配置，显式打开存储，创建实例并传入窄依赖，连接事件，注册路由，监听后启动共同运行、HA 连接和后台任务。停止和重启负责取消在途任务、关闭长连接及本应用拥有的媒体进程。模块导入不能启动服务、采集、定时器或业务写入；存储加载和 `start()` / `stop()` 由调用者明确控制。

```mermaid
flowchart TD
  Entry[server.js 组装] --> HTTP[lib/http/server.js 传输与认证]
  HTTP --> Account[account-routes.js 页面与 API 权限]
  HTTP --> Router[lib/http/router.js 显式顺序分发]
  Router --> Routes[lib/routes/ 请求与响应]
  Routes --> Services[lib/services/ 用例与实例]
  Entry --> Lifecycle[lib/lifecycle/ 启停与事件编排]
  Lifecycle --> Services
  Services --> Core[纯模型 / 规则 / 存储核心]
  Services --> Adapters[lib/adapters/ 外部协议]
```

- 路由采用 `{name, matches, handle}`；先匹配者结束分发，未匹配才交传输层处理静态文件和 404。添加接口先检查注册顺序与账号层白名单。
- 认证与角色在功能路由之前执行；`/healthz` 为独立健康检查。默认账号流程包含首次管理员设置、登录和会话；兼容共享令牌仍由 `security-boundary.js` 处理。不能把绑定本机地址或前端隐藏按钮当作业务授权。
- 3D 和相关异步素材任务捕获原管理员身份，使用 `lib/admin-recheck.js` 在等待后、写入前复核同一有效账号；兼容共享身份要求已配置的非空令牌。后台服务通过注入的 `assertAuthorized` 延续边界，撤权后不保存新模型建议。
- 依赖通过命名参数传入，不传整个应用对象，不使用全局服务定位器。服务/适配器不能反向依赖 HTTP 或导入入口；摄像头和语音的相互通知通过 getter、回调和窄接口连接。
- 配置实例保持稳定身份。`PUT /api/settings` 按白名单构建候选配置，成功写盘后更新内存；HA 连接变化先使相关旧许可失效，再持久化、切连接并重新核对来源。保存失败与已保存但连接恢复失败是不同结果。提示词使用独立 `/api/prompts`，与模型配置不是一个事务；其当前旧写路径在写盘异常时只记录日志，不能据成功响应宣称重启后一定保留。

账号角色与本人服务路径详见 [ACCOUNTS.md](ACCOUNTS.md)。普通成员可访问的资料、偏好和反馈有明确本人范围，不因此获得全屋 3D、设置或自动化授权能力。

## 3. 从功能找到代码

先找路由，再找对应服务/纯核心与测试；只有新增实例或跨模块事件接线时才修改入口。以下是导航，不是全部接口清单；具体方法、参数和权限以所列路由为准。

| 任务 | 路由或入口 | 核心实现 / 前端 | 验证入口 |
| --- | --- | --- | --- |
| 登录、账号与本人偏好 | `lib/account-routes.js` | `lib/accounts.js`、`lib/personal-memory.js`；`account.html`、`preferences.html` | accounts、account-routes、personal-memory |
| 家庭状态、空间与手动设备控制 | `lib/routes/household.js` | `lib/home-state.js`、`lib/spatial-intelligence.js`、`lib/household-context.js`；`device-model.js`、`device-controls.js` | home-state、ha-areas、device-controls |
| HA 协议与来源变化 | `lib/lifecycle/ha-connection.js` | `lib/ha-realtime.js`、`lib/adapters/ha-client.js`、`lib/services/ha-space-reconciliation.js` | ha-realtime、ha-registry-realtime、ha-space-reconciliation-security |
| 自动化定义与范围 | `lib/routes/automation-definitions.js` | `lib/automation-definition-service.js`、`lib/automation-aggregate-store.js`、`lib/services/automation-scope.js` | automation-aggregate-store、automation-p4-security |
| 自动化运行、暂停与历史 | `lib/routes/automation.js`、`lib/routes/automation-control.js` | `lib/lifecycle/automation-runtime.js`、`lib/automation-execution.js`、`lib/automation-history.js` | automation-runtime、automation-execution、automation-history |
| 照明评估、成员身份与反馈 | `lib/routes/lighting.js`、`lib/routes/care.js` | `lib/lighting-observer.js`、`lib/lighting-journal.js`、`lib/services/household-care.js`、`lib/identity-context.js` | lighting-observer、household-care、care-routes |
| 3D 布局、目录、事件和素材 | `lib/routes/home3d.js`、`lib/routes/room-scans.js` | `lib/services/home-layout-store.js`、`lib/services/room-photos.js`、`lib/services/room-experience.js`、`lib/services/room-video.js`、`lib/services/room-generation.js`、`lib/services/room-scans.js`；`home3d/` | home3d、home3d-auth-http、room-generation、room-live |
| 户型识别和语义审阅 | 3D 路由下的识别入口 | `home3d/plan-recognition.mjs`、`lib/services/home-plan-understanding.js`、`lib/home-plan-semantic.js`、`lib/home-plan-evaluation.js` | plan-recognition、home-plan-semantic、home-plan-evaluation |
| 摄像头注册与多来源 | `lib/routes/camera.js` | `lib/camera-matrix.js`、`lib/camera-routes.js`；`cameras.html` | camera-matrix、system-smoke |
| 预览、快照和收音共享 | `lib/routes/media.js`、摄像头路由 | `lib/services/camera-runtime.js`（内含 MediaHub）、`lib/media-preview.js`、`lib/adapters/ha-camera-observation.js`；`camera-preview.js` | media-preview、camera-runtime、service-boundaries |
| 主动视觉、声音感知和暂停 | `lib/routes/insights.js`、`lib/routes/perception.js` | `lib/services/vision.js`、`lib/services/audio-transcription.js`、`lib/lifecycle/periodic-tasks.js` | vision-performance、perception-control、periodic-tasks |
| 自然语言、语音与执行验证 | `lib/routes/commands.js`、`lib/routes/voice.js` | `lib/services/assistant.js`、`lib/services/voice-pipeline.js`、`lib/services/speech.js`、`lib/services/device-actions.js` | device-status-qa、voice-conversation、light-verification |
| 设置、提示词与账单 | `lib/routes/settings.js`、`lib/routes/usage.js` | `lib/settings-patch.js`、`lib/services/token-usage.js`；`ui-integration.js`、`usage-charts.js` | settings-patch、ha-connection-settings、token-usage |
| 备份、迁移与恢复 | 离线 `scripts/data-admin.js`、`scripts/automation-storage.js` | `scripts/data-admin.js`、`lib/automation-storage-migration.js`、`lib/automation-restore-review.js` | data-admin、automation-storage、automation-restore-review |
| 冻结预览与隔离运行路径 | 离线 `scripts/stage-preview.js` | `lib/preview-bundle.js`、`lib/runtime-paths.js` | preview-bundle、preview-bundle-security、runtime-paths |

表内测试名称为文件/功能检索前缀；用 `rg --files test` 找到具体文件，避免把导航表当作固定测试命令。

## 4. 事实、事件和自动化执行

结构化规则沿用共同运行记录：规则引擎在首次成立事件进入持续条件时捕获可选 `homeEventId`，经原匹配/触发日志链写入 `run.context`，不新增事件存储或调度器。运行记录保留定义/授权版本；审计引用不参与执行授权，旧记录不回填。无事件来源的显式建议与手动触发保持无该字段，家庭事件原文仍遵循原保留期。

HA REST 提供查询与动作；`lib/ha-realtime.js` 通过 WebSocket 认证、订阅状态及目录变化并恢复连接。`ha-connection.js` 用连接代次隔离旧响应；完整目录轮次和订阅确认后，来源核对服务才安装可用目录。未配置或传输初始化失败可保留应用运行，但家庭来源保持不可用，不能据此放开自动化。

`HomeState` 区分 `device.state.changed` 与 `device.state.observed`：前者表示真实语义变化，后者用于快照或元数据确认。来源顺序保留高精度值，接收时间决定新鲜度；HA `last_changed` 不能充当持续在线心跳。私有 HA context 用于动作相关性与归因，不直接公开到页面。

接入使用 `commitFactBatch` 先持久化、再通知订阅者；失败恢复内存并锁定后续接入和相关读取，尽力写入故障标记。**状态 JSON 与 SQLite 账本不是跨文件事务**；标记也写失败时不能承诺跨进程原子恢复。需要通过离线工具恢复同一套匹配备份后重启，不能自动清错或重放设备操作。HTTP 家庭状态错误返回 503；页面保留目录并将动态值标为未知。

自动化当前写路径已收敛为统一聚合服务，模式为 `off` / `suggest` / `auto`。共同 Runtime 接收事件、持续条件检查及照明评估，共同运行库管理运行、目标锁、暂停和不确定结果；规则与照明领域模块提供评估逻辑，不再各建定义权威源。快照可以更新事实或取消失效条件，不能作为新动作激活事件。事件驱动没有取消持续条件与超时检查。

执行前在底层再次检查定义/许可版本、运行所有权、生命周期代次、实际动作及来源可用性。重启、共同暂停、HA 来源或空间变化会使相关照明许可失效；恢复连接和取消暂停不等于重新批准。执行受理、状态验证和最终结果分开记录；前端不重新推导“成功”。手动控制与外部变更参与接管/偏离判断，不能仅凭状态变化就宣称准确识别了操作者。

快捷按钮和详情抽屉共用 `device-controls.js` 及既有 `/api/ha/services/…` 手动控制入口，依靠 HA 回读更新界面；自动化执行还经过 `device-actions.js` 和派发守卫。共享 HA 适配器不表示手动与自动化有相同授权。详见 [AUTOMATION_AGGREGATE.md](AUTOMATION_AGGREGATE.md)、[AUTOMATION_RUNTIME.md](AUTOMATION_RUNTIME.md)、[AUTOMATION_STORAGE.md](AUTOMATION_STORAGE.md)、[DEVICE_CONTROLS.md](DEVICE_CONTROLS.md)。

## 5. 3D、照片与视频的关系

- `home-layout-model.js` 是浏览器/Node 共用的纯验证与几何核心，拥有类型目录、米制尺寸、角度和颜色合同；`home3d/app.mjs` 管草稿、属性表单、撤销、保存及离开保护。保存使用布局版本检查，失败保留草稿，冲突不覆盖另一个页面的新版本。
- `home3d/scene.mjs` 管渲染、拾取、资源释放及碰撞；`objects.mjs`、`model-placement.mjs`、`device-presentation.mjs` 管模型、尺寸占位和实体/紧凑标记选择；`flat-scene.mjs` 提供平面降级。家具、电器模型及展示样式不改变设备类型与执行能力。颜色、任意方向和替换模型要经过同一保存/撤销路径，新模型用新几何校验占位。
- 建筑适配 `owlnest-adapter.mjs` / `owlnest-scene.mjs` 和固定来源 `vendor/owlnest/`；家具资源由 `owlnest-furniture.mjs` 安全加载，旧异步结果用代次淘汰，材质与对象资源隔离。第三方渲染代码不拥有应用配置、家庭许可或设备执行入口。
- `home3d/state-observation.mjs` 将目录与实时事件投影为新鲜/未知状态；`home3d/household-context.mjs` 使用共同上下文接口和白名单 SSE 失效通知，合并更新，阻止撤权或换来源后的旧响应回写。
- 本地户型识别由 `home3d/plan-recognition.mjs` 在 Worker 处理图像轮廓；明确同意后的视觉语义任务由 `home-plan-understanding.js` 承接，输出需审阅并作为草稿应用。尺寸标定使用 `plan-calibration.mjs` 与共用任务组件。几何合法和识别准确是两种验收，`home-plan-evaluation.js` 提供一对一匹配对照。
- 照片和视频保留各自素材、人工点位及任务版本。`room-overlay-editor.mjs`、`room-overlay-helper.js`、`photo-link-scope.js` 处理人工确认、取消、冲突与有效范围；模型猜测的关联不能直接成为操作按钮。视频还要求当前播放和校准证据有效，照片不冒充实时画面。
- 照片家具生成、实景扫描与本机模型导入是独立素材流程，均不授予设备执行权；不能把它们描述为自动恢复精确真实住宅。显式模型任务核对同意、素材上下文、管理员会话和费用，取消按唯一任务限定，迟到结果不覆盖当前布局。
- 编辑布局/点位时只编辑，不操作设备。浏览模式下，灯/风扇明确快捷操作、窗帘开停合、温控目标调节复用统一能力策略；未知用途开关与复杂参数进入详情，传感器只读。光照表现由 `home3d/lighting.mjs` 从新鲜灯状态推导，有固定预算，不发送开关指令。

- `device-groups.mjs` / `laundry-groups.mjs` 按明确设备身份集中展示功能；`laundry-split.mjs` 与其任务弹窗支持独立洗衣机/干衣机/上柜，沿用布局草稿与保存，不合并两台机器或增加执行能力。
- `opening-model.mjs` / `opening-editor.mjs` / `opening-manipulator.mjs` 共用门窗几何和可视化编辑；落地玻璃下部固定、上部窗扇，建筑外观与 HA 窗帘状态分离。`label-visibility.mjs` 只筛选标记，不修改设备身份与房间归属。
- `vacuum-position.mjs` / `vacuum-map-editor.mjs` / `vacuum-visual.mjs` 负责地图配准、可信遥测与显示；人工摆放不冒充实时位置。`camera-spatial.mjs` 显示目标估计及可选确认身份，身份不延长位置新鲜度。
- `television-player.mjs` 复用现有 HA/Jellyfin 媒体解析接入 VideoTexture；仅 3D 播放、浏览器预览和实物播放语义分开。环境光模式、照明材质和动态资源预算均属于展示层，不新增控制命令。完整高度裁切余量避免墙顶共面碎点，真实硬件性能仍须专项验收。

飘窗在原window/glazing开口上保存可选bay台高/进深，房间平面及外窗平面保持不变。home-layout-model校验范围、凹角内伸和共享墙限制，并提供唯一台座footprint；opening-model/editor负责统一编辑与草稿。bay-window.mjs与原Owlnest/fallback渲染接入同一几何，室内导航将平台视作不可步行障碍。该属性不增加HA设备或采集，也不宣称基于地平面的相机投影能准确定位站在家具/窗台上的目标。

完整需求、空间建模与验收分别见 [3D_HOME_REQUIREMENTS.md](3D_HOME_REQUIREMENTS.md)、[3D_HOME.md](3D_HOME.md)、[3D_HOME_ACCEPTANCE.md](3D_HOME_ACCEPTANCE.md)、[ROOM_LIVE_INTERACTION.md](ROOM_LIVE_INTERACTION.md)、[ROOM_PHOTO_GENERATION.md](ROOM_PHOTO_GENERATION.md)。

## 6. 摄像头、感知和个人记忆

摄像头统一注册在 `CameraMatrix`，兼容 RTSP 和 HA 摄像头；主来源决定共享预览/收音路径，切换时清理旧帧与旧采集。RTSP 的 `MediaHub` 共享视频、快照和音频消费者，受限 JPEG 解析、客户端背压、缓存及有界重连避免争用；HA 代理帧观察只读现有字节，不另开抓流进程。HA 来源和 RTSP 分别报告状态，连接建立或完整 JPEG 标记不代表长期流畅或像素正确。性能验收必须测首帧、持续帧间隔、运动画面及断线恢复，见 [CAMERA_RELIABILITY.md](CAMERA_RELIABILITY.md)、[VIDEO_MATRIX.md](VIDEO_MATRIX.md)。

`GET/POST /api/perception` 是持久化的**自动感知**开关。关闭后使后台视觉、声音和身份相关感知代次失效，取消在途模型请求并停止语音管线；重启仍读取保存的关闭状态。HA 事件、设备操作、摄像头预览和布局编辑不是大模型感知。手动“立即感知”、问答、测试模型连接及明确同意的户型/照片任务仍有各自入口，可能调用模型；已经发送给供应商的请求也可能产生费用。该开关不是禁止全部模型请求的总断网开关。见 [VISION_PERFORMANCE.md](VISION_PERFORMANCE.md)。

成员身份由本人明确登记和同意管理；本地特征通过受限 Python 进程提取，样本走内存 stdin，不把原始生物样本或特征加入云模型提示词。按空间、来源、占用会话融合身份，未确认或过期保持不确定。旧 `FaceIdentity` 和 `home-memory` 保留档案读取/撤回与兼容观察职责，不拥有新的本人偏好写路径。

个人偏好经 `personal-memory.js` 限定账号成员及当前应用 schema，默认通过 `embedded-memory.js` 使用固定来源的独立 memory-core；可选远程使用 `HOMESENSE_MEMORY_URL` 和受限应用凭据，两项不完整时报不可用，不静默切换存储。当前产品偏好入口聚焦晚间照明亮度，不能宣称已覆盖所有人的全部生活习惯。

反馈派生候选需同类三个独立会话的有效纠正证据。批准前 `HouseholdCare.reviewPreference` 再核对共同运行、最新反馈版本、成员、空间和基础偏好；缺证据或已变更则关闭失败。反馈与批准共享当前进程成员锁，**不提供跨实例或远程供应商事务**；候选不会自动批准。详见 [MEMBER_IDENTITY_AND_CARE.md](MEMBER_IDENTITY_AND_CARE.md)、[MEMORY_FEEDBACK.md](MEMORY_FEEDBACK.md)。

## 7. 私有存储、恢复与发布

配置由 `HOMESENSE_CONFIG_PATH` 指定，未指定时读取源码目录的 `config.json`。数据目录由 `HOMESENSE_DATA_DIR` 指定；兼容旧环境变量，未指定时仍落源码目录。部署和隔离预览应明确指定私有路径，见 [DEPLOY.md](../DEPLOY.md)。配置、运行库、图片、声音与备份均不能作为公开源码资产。

| 私有数据 | 当前文件/目录 | 说明 |
| --- | --- | --- |
| 家庭事实与事件 | `home-state.json`、`home-events.json`、`nova-runtime.sqlite` | 文件名保留兼容；事实 JSON 与事件库不是一个事务 |
| 自动化定义、许可、运行与反馈 | `automation-store.sqlite` | 入口显式打开存储；旧文件有迁移栅栏，禁止多写入者或双进程共享运行目录 |
| 个人偏好 | `personal-memory.sqlite` | 内嵌 memory-core 模式；远程模式由独立服务拥有存储 |
| 账号与成员资料 | `accounts.json`、`accounts.json.sessions.json`、`household-care.json`、`member-features/` | 会话/同意/本地特征有各自生命周期 |
| 模型用量 | `model-usage.sqlite` | 区分本地/远程、分页与趋势；报价是估算，缺失用量不能按零费用解释 |
| 布局与素材 | `home3d-data/`、`snapshots/`、`audio/` | 布局、底图、照片、视频标点、生成任务与扫描资产分别保存 |

数据保留规则不是一个覆盖所有文件的统一 TTL：旧 RuntimeLedger 的启动清理不会统一删除 canonical 运行/反馈、模型账单、偏好版本或用户素材。恢复应使用离线数据管理工具，不能在运行时拼接不同时间的配置和数据库。

离线 migrate/restore 使用同父私有暂存、清单和二次摘要验证，成功准备后才独占交付目标；restore 还写入并回读恢复标记，恢复后的许可另行审核。失败只清理本次暂存/空预留，不覆盖既有目标。普通迁移保留账号和既有标记，不自动增加恢复标记。Node 缺少跨平台目录 `RENAME_NOREPLACE`，不能承诺防御最终检查后的恶意本机目录替换；可信私有父目录和离线操作仍是前提。

`lib/preview-bundle.js` 按精确白名单和内容清单冻结代码与静态资产，不包含私有数据；清单一致性不是签名、隐私批准或发布资格。公开模型/图片须固定来源并经过 `public-asset-policy` 校验。提交前的工作区检查与推送前的历史/元数据检查是不同门槛；不得跳过隐私钩子。正式发布还需许可、目标平台部署/回滚及真实家庭长期证据，详见 [COMMERCIAL_RELEASE.md](COMMERCIAL_RELEASE.md)、[CONTAINER_SOURCE.md](CONTAINER_SOURCE.md)。

## 家庭 Agent Harness：当前接入与目标设计

完整目标、需求和阶段门槛分别见 [FAMILY_AGENT_HARNESS.md](FAMILY_AGENT_HARNESS.md)、[HARNESS_REQUIREMENTS.md](HARNESS_REQUIREMENTS.md)、[HARNESS_PLAN.md](HARNESS_PLAN.md)。H0整理只读规划依据，H1在同一依据上生成受约束的观察建议。当前先接通照明单场景，H2复用原照明运行者接入受限行动；通用多步骤任务状态机仍为后续阶段；不增加第二套家庭事实、偏好或执行权威。

- `lib/household-agent-context.js`：纯函数，按唯一保存房间筛选事实、显式家具位置、身份与本人确认偏好、近期事件和固定约束，输出schemaVersion1的observe上下文；限制为16KiB，标明省略、未知与有效期，executable始终false。不是全量物品跟踪或通用知识库。
- `lib/services/household-agent-context.js`：显式注入既有成员上下文、偏好读取与系统状态；仅在新鲜身份可靠对应当前管理员成员时读本人偏好，超时/失效给出脱敏缺口，异步后重新检查身份与授权。不会调用模型或写记忆。
- `lib/routes/home3d.js`：`GET /api/home3d/agent-context?roomId=...`复用现有管理员屏障；请求前后核对空间注册、HA连接、来源、布局与事实版本。三维保存区域ID与家庭状态中文键仅通过唯一明确注册映射对齐，冲突不猜测，两个上下文入口复用相同只读投影。
- `home3d/household-context.mjs`：在已有空间状态内增加默认折叠的“理解依据”；只在用户展开已保存空间时读取，换空间、关闭、编辑、状态失效和迟到响应均清理旧结果，不增加顶层菜单或自动模型调用。
- `lib/services/lighting-observation.js`：将原有LightingObserver的只读偏好提供者装配从入口移出；照明观察和H0引用同一实例读取接口，记忆仍由独立核心持有，无新部署与数据迁移。

- `lib/household-observation-plan.js`：纯候选策略、语义依据指纹和计划契约；复用照明阈值、主灯筛选与设备能力。已批准偏好仅用于当前本人及原晚间时段。近期目标灯的人工或未归因变化让建议等待，其他传感器更新不冒充人工干预。输出原因、依据引用、预期回读和有效期，所有步骤不可执行。
- `lib/services/home3d-agent-evidence.js`：H0/H1共用房间依据读取与来源/布局/主体复核；显式注入已有投影与读取函数，不持有新的家庭事实。H1忽略纯心跳时钟，所选房间事实变化仍使请求失效。
- `lib/services/household-observation-plan.js`：按请求生成建议，不设后台循环。当前零或一个有效行动候选直接本地返回，不读模型配置、不记模型账单。多候选协议保留明确同意、并发/冷却/缓存与异步后复核，不生成或扩大授权。
- `lib/adapters/household-plan-model.js`：有限候选选择协议；仅传请求内别名和有界结构，不传家庭名称、实体/成员标识、照片、视频或坐标。完整请求8KiB、响应8KiB、输出512Token、单次网络等待8秒、无重试和重定向；返回只允许已列候选ID。一次实际派发记账一次，失败或取消用量可未知；端到端时间还包含事实读取。
- `POST /api/home3d/agent-plan`：复用管理员与空间来源边界，严格校验请求；刷新事实后复核语义、能力、身份与布局，响应结束或取消中断请求。页面在已有空间状态区按需展示建议，无执行按钮，无新的顶层入口。

- `lib/services/household-harness.js`：H0/H1/H2的窄依赖装配，入口不堆业务逻辑。
- `lib/services/household-plan-handoff.js`：建议的短期服务端收据及已有授权匹配，不拥有新授权或事实。只接受当前本人、明确家庭空间、唯一现有照明定义、关闭的固定灯具及同版本已批准偏好；亮度仍须在原范围内。默认observe不调用运行者、不创建运行记录或任务；显式execute才委托原Care复核。收据绑定主体、空间语义、原来源/布局边界、定义/授权版本和代次，最多100项、最长60秒，重启失效；在途/已提交结果不会盲目重试。
- `lib/routes/home3d-handoff.js`：`POST /api/home3d/agent-plan/handoff`，仅接收receiptId/requestId及可选mode（默认observe），正文1KiB；拒绝设备、动作、参数与查询字段，上传后、读取后和返回前复核原管理员；断开中止等待并保留结果可能不确定的语义。
- `lib/services/lighting-authorized-recheck.js`：原Care内部的一次性限制，不是新执行器。目标委托复用 `evaluate → LightingRunner → Runtime → DispatchAuthority → DeviceActions`；不经过全局tick、不触发摄像头/人脸/模型。请求约束在原缓存Runner实际效果派发时捕获，并通过lighting-executor的evidenceGuard传入共享适配器；结束后失效，迟到请求不能继续派发。稳定时间不足不排新任务；已有会话、接管、冲突、暂停、旧授权及不确定租约沿用原规则。
- H2 verified结果还需共同运行账本证明：同一lighting/auto运行、定义/授权版本/代次、本人、固定灯具的已完成验证动作与succeeded结果。HTTP受理或灯状态单独变化均不等于成功；超时、读回失败或未知结果引导既有运行记录，不新建自动重试。
- `home3d/household-context.mjs`：沿已有行动建议显示“本次仅观察”和许可核对结论，只有匹配时提供单次确认交接。传输不包含动作载荷。实际状态变化使旧建议失效；本次已提交结果以历史运行结果展示，不恢复旧建议或权限；房间、来源、编辑、离页和撤权仍阻止旧响应回填。

阶段进度唯一维护在ROADMAP；H0上下文完整性状态只描述资料缺口，不是设备执行许可。场景规则和原自动化执行仍沿既有路径，不被H0/H1或H2重建。

## 8. 修改与验证约定

1. 先读本表对应模块和专门设计，再限定本轮数据所有者、入口、执行边界及文件负责人；团队分工按 [AGENT_TEAM.md](AGENT_TEAM.md)，交互按 [INTERACTION_DESIGN.md](INTERACTION_DESIGN.md)。
2. 纯模型处理验证、投影和决策；路由处理方法、参数与响应；服务持有实例状态和用例；外部协议放适配器；后台启停放 lifecycle。不要为新增功能重建第二条执行或偏好写入路径。
3. 先运行受影响测试，再运行 `npm run check`（架构、UI 检查和全部自动测试）。架构检查当前限制入口 900 行、路由 700 行、其他后端模块 1,100 行；不通过压缩源码、增加上限或关闭检查绕过职责治理。
4. UI 验证覆盖完整入口、桌面/窄屏、待处理、失败和恢复；使用虚构设备与独立登录域，避免覆盖真实家庭会话。合成测试不能替代真实媒体、设备动作及长期稳定性验收。
5. 文档同步需求、设计和质量记录；未验证条件明确记录。`npm run privacy:worktree` 仅检查当前工作区，提交/推送前还必须按 [AGENTS.md](../AGENTS.md) 检查待发布内容、全部待推送提交和作者元数据。`npm run release:check` 是检查入口，不执行发布，也不自动证明法律和现场条件已达标。

## H3 空间身份与纠正（2026-11-18）

`identity-context.js`保留短期、空间/occupancy.since限定的识别证据，不承担认证。`member-identity.js`拥有登记同意、本人确认、纠正和隐私安全的selfContext。多位手动声明并存，匿名视觉证据不被已有手动身份覆盖；语音不可独立确认。撤回本人后，当前有人过程抑制其自动重新匹配，显式本人确认可恢复；新的有人过程重新建立证据。迟到识别检查实例代次和身份失效代次。

语义revision绑定来源、成员、冲突、纠正与过期变化，正常新鲜度刷新不改变版本。H0在所有异步提供者读取结束后重新核对身份及revision；H1指纹包含revision；H2原照明复核在异步检查与实际派发处继续验证revision，不能沿用纠正前许可依据。新字段不构成授权。

`GET /api/care/identity/self?spaceId=…`只返回本人的空间身份摘要，不返回其他成员标识/姓名；`POST /api/care/identity/clear`和既有confirm只接受单一spaceId，返回同一隐私摘要。账号与成员复用原位置确认入口，家庭感知显示匿名/冲突事实；无新模型、存储或菜单。身份运行态不持久化，重启重新确认，不迁移生物识别资料或个人记忆。

## 空间占用：移动脉冲与持续存在（2026-11-18）

HomeState是唯一占用事实所有者；`space-occupancy.js`从原实现提取证据归一和融合，不增加存储、调度器或模型。HA `motion`是脉冲；`occupancy/presence`和已有明确有人/无人语义是持续电平。运动依据实际ON及last_changed，快照last_updated不延长它；持续电平快照可以刷新可用性，但重复OFF不重置absenceSince。源切换、不可用、过期不构成离开证据。

默认移动新鲜窗口30秒，停止移动立即转暂留；暂留置信度上限0.65、从真实移动起最多90秒，之后未知而非无人。持续存在OFF连续30秒才确认无人，期间为未知/等待离开确认；新的ON取消，观察中断则重新等待。新鲜/暂留/等待/无人通过原occupancy.phase投影到3D和空间上下文，不另建第二份状态。

暂留不能确认身份、读取个人偏好或进入H1/H2个人照明执行，H0显式复核占用置信度>=0.7及非暂留。原有可靠事实、账号/授权、手动接管等执行约束不变。空间上下文从未知/冲突恢复为可靠有人时重新进入entering，连续15秒后active；确认无人继续沿原暂离/离开宽限策略。通用非HA旧事件保留兼容，不把新增保守推断伪装成实测。

## 三维设备类型呈现（2026-11-18）

`home3d/device-presentation.mjs`的deviceVisualKind按已有外观覆盖、实体域和明确device_class提供只读kind/label；不猜名称、不修改设备能力。objects.mjs复用该映射，为简化/位置估计标记提供有界类型几何，保留原位置、方向、碰撞选择和raycast身份。普通详细模型保持原占位约束，避免通过放大模型解决可辨认问题。

屏幕标记与几何共享类型语义；控制仍完全由原DeviceModel/DeviceControls及原授权回读链决定。表示方式不得因用户选择了不同模型而改变HA服务。资源不包含家庭模型或截图，不引入外部模型请求或新依赖。

## 家具主体色与属性回显（2026-11-18）

家具构建时记录color（自定义覆盖或null）、defaultColor（原始主体材质sRGB）和effectiveColor（覆盖或默认）。主材质按可见、不透明、非金属表面的面积加权选择，不能把深蓝/深棕主体当成黑色装饰而跳过；参考照片颜色只有实际可对应主体时才作为默认依据。元数据只属于场景实例，不迁入布局或独立记忆。

scene.furnitureData将同一组元数据交给原属性面板，默认色卡不再使用固定棕色。选择颜色直接作为主体基础色，不再乘旧颜色亮度；独立装饰/金属材质保持，克隆材料归对象所有，避免串色和污染缓存模板。异步Owlnest替换复用effectiveColor，避免载入前后默认配色跳变。属性写入、撤销和保存仍走原布局链路，原生颜色输入仍在change确认后应用；真实屏幕像素仍受光照、阴影和纹理影响。

## 灯具光影编辑（2026-11-18）

placement.lighting为可选、严格白名单的局部展示参数：type、range、intensity、direction、tilt；仅实际light域可使用，默认布局无需迁移。光斑半径0.3–8米、强度0–2倍、空间内方向0–359°、倾角0–70°，未知字段/非有限数值/错误类型拒绝。updateProperty、撤销、统一布局保存与既有管理权限仍是唯一写入路径；配置没有实际开关或亮度权限。

light-editor.mjs在原灯具编辑属性顶部生成范围/强度与后置类型/方向设置，复用app原属性变更；一次change确认一个修改，不按每帧重建输入。Scene.setLightingPreview和lightingPreviewId限定活跃编辑、选中且在线已知的实际灯具；只在RoomLighting内部模拟，不改catalog、HomeState、记忆、HA或持久化预览。正常参数应用保留同灯预览；切换对象、离开/隐藏、未知与不可用清除；显式开启时仅聚焦一次。

RoomLighting用桌面6/窄屏3个可复用局部光斑替代原全局SpotLight池：按实际灯具亮度/颜色和保存参数生成软边光斑，与房间轮廓三角形裁剪，兼容凹形空间；局部材质亮度按房间内位置采样且克隆隔离。预览优先占一槽，普通真实关灯保留短暂渲染渐隐，显式预览结束/来源失效立即清除。prepareRebuild在世界对象重建前恢复材质并脱离效果池，最终dispose释放资源。保留原太阳光/环境光与其阴影，不宣称精确灯具投影、实测照度或实景重光照。


## 设备方向直接交互（2026-11-18）

DeviceRotationControl为独立布局交互模块，通过显式回调读取当前选中设备、局部空间坐标及投影；使用地面指针在所属空间内的方位差计算连续角度，房间旋转不影响计算。它不直接写布局、HA或服务接口。预览复用previewAngle/previewObjectRotation，松开复用applyProperties，继承校验、撤销与保存；无效/取消/切换选择/退出/保存前终止未提交拖动。DOM箭头在模型对称或紧凑呈现时仍提供方向依据。静态资源与本机预览打包均精确登记该模块。FlatScene有独立临时rotationPreview，重绘不修改canonical布局，换选择和重载清理。


## 工作区面板与设备选择（2026-11-18）

workspace-panels.mjs提供可见面板的局部矩形及InspectorToggle，仅拥有面板收起状态和焦点，不拥有业务布局或执行API。原renderProperties末尾同步选中对象，表单DOM在收起/展开间保留；标记投影使用同一几何信息避让。display-policy.arrangeDevicePins支持blockedRects和selectedId，先处理选中项、保留输出顺序，单标记候选搜索最多512次，不写位置。

App.select明确返回成功/拒绝，所选设备缺少标记时重建展示候选，已有标记不重建以保留键盘目标。activateDevice先通过选择保护，再沿原DeviceModel/DeviceControls权限与动作流程。HomeScene与FlatScene配对主指针、累计移动、捕获及取消；明确拒绝的选择不创建拖动事务。新增模块在账号静态代码白名单和本机快照清单精确登记，私有接口权限保持。


## 设备定位与屏幕标记（2026-11-18）

App.locateDevice复用visibleDevices当前展示投影，检查活跃/忙碌/位置编辑及待提交属性，再由workspaceFocusPoint根据可见面板矩形求视口空位，调用Scene.focusDevice。HomeScene只创建相机tween，保留视角方向并将实际模型世界原点投到目标屏幕点；FlatScene只调整center和受限scale。两者不选择对象、不写布局或调用设备服务。目录只有选择成功后发起定位，输入失败时保留原表单。

device-anchor.mjs是同步纯展示层，仅在浏览中为选中设备的原投影/排布标记生成指引，遇不可见或阻挡则清除，重复几何不重建DOM。selected pin宽度保存在该pin记录，隐藏时继续沿用，名称变化后失效；不写业务模型。新增模块在静态代码与本机快照精确清单登记。RoomExperience等待前记录selection身份，迟到资料不覆盖后来选择；显式相机聚焦与对象选择分离。


### 布置适配与手工件隔离（HOME-GENERATION-STABILITY）

`home3d/objects.mjs` 的 `furnishingObject` 在完整预置集合上计算房间适配，再移除被替换的预置。手工模型保持独立变换与米制几何，追加或替换不参与预置包围盒；无预置使用有限尺寸兜底。照片重建路径仍独立，不新增存储、模型请求、公开资源或写入接口。卧室默认柜体与床保留间距。`model-placement.mjs` 沿用同一渲染几何搜索空位，避免检查时与添加后产生不同障碍范围。

回归入口为 `furnishing-generation-stability` 与 `furnishing-addition-journey`，覆盖多种房形、追加/替换、实际公开模型写入及序列化重载；门洞通行约束仍待后续实现。


### 门口初始落位约束（HOME-DOOR-CLEARANCE）

`home3d/model-placement.mjs`导出纯`doorClearances(room)`，从门所在墙、宽度/offset与房间有向面积得到局部门前保留体；同一footprintsOverlap处理门区与候选渲染占位。placementForModel先取整anchor再校验，原家具占位搜索、数据所有权与限权机制不变。不新增模块请求、存储字段或模型调用。`object-dialog.mjs`复用共用错误区域与任务体，不能在无位置时静默退出；坏门数据直接报错，不以跳过门洞冒充避让完成。门区默认0.8米深、两侧各0.06米、y=.17至min(2,层高)，与现有家具地面基准=.12一致；不是完整路径规划。

测试入口：door-placement（绕序、四墙/斜墙、全局变换、凹形、门窗、普通/增厚地毯、精度及错误输入）与object-appearance-dialog（失败保持输入和共享错误承载）。


### 自动落位的门前约束（HOME-DOOR-CLEARANCE）

`home3d/model-placement.mjs` 的纯 `doorClearances(room)` 从本地米制轮廓、门所在wall、offset和width构建内侧接近体，使用有向面积确定两种绕序下的内法线，输出与原footprintsOverlap相同的负yaw坐标合同。宽度为门宽+0.12米、深度0.8米；垂直范围从家具地面基准0.12米以上0.05米至min(2米,房间高度)。window不生成接近体。

placementForModel在最终毫米取整后，以同一渲染几何校验边界、门区和原家具障碍；不修改输入、不迁移布局、不调用外部服务。ObjectDialog仍只有原添加任务；无安全位置由共用错误区域显示并保留输入。未扩展手工拖动、预置组或照片建议的提交规则，不把门前接近体等同完整通路/开门扫掠计算。


### 日常空间视图的责任收敛（HOME-SPACE-CLARITY）

`RoomExperience`只维护单个空间选择与3D/照片/实时/扫描模式；移除独立邻接导航DOM和三维中的照片选择条，不改变空间数据、三维控制或照片标记身份。模式切换先检查当前来源；显式失败不持久化、保留有效视图，恢复失效偏好退回三维。`HouseholdContextView`保留事实、依据、观察规划与受限交接的原职责，新增外层原生空间动态详情，关闭复用原abort和语义栅栏；已提交结果与费用不确定说明保留外部入口，异步toggle不得二次清理掉这些信息。

样式仍在workspace.css，状态详情定位覆盖层而非第二个状态工作区；无新增API、全局状态存储、后台模型或授权。对应验证为space-view-clarity、space-context-details及原照片/视频/编辑移交/规划安全回归。


### 画布与控件几何（HOME-CANVAS-FIRST）

home3d/workspace.css通过html[data-view=home3d]限制页面标题和导航布局；工具、媒体切换、HouseholdContext和反馈仍为stage的兄弟，不改变照片/视频的坐标父级。workspace-panels.visibleWorkspaceRects从所属workspace收集浮层和展开正文，再换算为stage本地坐标；原设备标记、连线、方向手柄与定位共用此投影。参考预览不再访问已删除的brand small节点。

Home3DApp.api仅将自身12秒超时转为REQUEST_TIMEOUT，外部主动取消/HTTP认证原语义保持。refresh失败仍failObservation降级；状态增加source所有权，静默成功恢复只清catalog自身错误。诊断原文不反射到同步提示。验证入口为canvas-status-recovery和workspace-panels，运行边界与布局数据所有权不变。


## HOME-DAILY-USE 模块责任

`home3d/furniture-assist.mjs` 是米制局部坐标的纯摆放计算；`furniture-editor.mjs` 连接当前布局与场景的真实形状、复制草稿和世界坐标引导线。`scene.mjs` 提供 live footprint/parts、模型预览及最终合法性复核，`app.mjs` 继续拥有选择、撤销和唯一布局保存路径。不是另一套空间或设备存储。

`device-controls.js` 仍是人工设备操作的唯一前端写入入口，按设备操作版本隔离旧轮询，显式有界等待，保留真实回读与受理区别；`device-action-feedback.mjs` 只展示结果，不发请求。3D的安全重试转回同一控制器，未知结果仅重新读状态。公共API桥接取消信号并保留HTTP状态；账号静态清单与预览清单仅增加三个明确的无数据源模块，不放开动态路径或私有文件。


### HOME-AXIS-SIZE 展示模型尺寸（2026-11-19）
唯一布局数据保留家具 `decor.items[].axisScale` 与设备 `appearance.axisScale`，x为宽、y为高、z为深；各轴0.1–10，缺省1，全1省略。家具原 `scale` 语义保持，渲染一次叠加；校验、嵌套写入与重置共用HomeLayout。纯尺寸模块按当前局部真实几何计算目标轴因子，避免世界AABB在旋转时串轴；实际碰撞继续使用完整模型/部件。设备只缩放bodyRoot，不改变点击定位圈、HA实体、控制能力、授权、光照能量或家庭事实。异步模型替换保留父层三轴。设备紧凑回退时，尺寸编辑仍量完整模型。


### HOME-LIVE-OPERATIONS 媒体控制复用
RoomLiveView负责画面生命周期、新鲜度、当前room/camera/generation与锚点门禁；RoomExperience负责共用媒体反馈、视图切换与已有设备列表。亮度/风速按DeviceModel声明范围、步长及command校验后继续Home3DApp.control action→原DeviceControls权限/回读链，不新增设备写路由。反馈使用同一deviceFeedback Map与feedbackMarkup，在媒体节点原位更新，刷新/重试继续homesense-device-result-retry；不因3D stage隐藏而丢结果。UI布局收敛不改变后端数据、摄像头取流策略或执行范围。

HOME-LIVE-OPERATIONS联调修正：room-video使用独立fixedViewSimilarity核验32×24灰度原坐标的分散静态结构，允许亮度增益/偏移与少数局部运动，不进行几何warp；通用viewSimilarity语义保持。视觉不符只暂隐藏人工点位；来源或上下文不符仍永久失效。原quality、新鲜度、scope、授权、token/CAS门禁全部保留，不增加模型调用。


### HOME-MULTI-CAMERA：按来源媒体与视角隔离
createCameraLivePool为显式cameraId提供live/status/frame/readFrame/sync/stop窄接口。主RTSP复用MediaHub、其它RTSP按需复用同款CameraRuntime并关闭空闲snapshot fallback；HA任意camera复用已有MJPEG adapter。首页无id接口保持默认摄像头。selected流持续复核管理员会话授权，换源/暂停/sync/stop关闭租约与上游；客户端CameraPreview({cameraId})绑定该id路径与generation。

RoomVideo按room+camera分区记录与revision，prepare/anchor/calibrate/cancel显式query，令牌、jobKey、来源和异步核验同scope，模型校准仍全局单任务。旧room文件仅按精确source key提取可证明归属子集，原文件保留且Atomic写失败可重试。默认来源重置会停止现有校准并清prepared token；其它镜头禁用时，旧取消请求可能被当前名册拒绝，来源门禁仍阻止结果保存，已发出的模型请求可能等待超时。该受限取消路径保留为后续优化，不扩大取消权限。Server仅组装pool与生命周期/readFrame。


CAMERA-SNAPSHOT-STATE：CameraMatrix仍为快照队列和快照health唯一写者，RTSP capture额外传current camera作为第三参；createSharedCameraCapture的可选getCaptureById窄依赖转至LiveCameras.capture(id,signal)，旧两参/HA路径兼容。按id/source共享一个采集/质量任务，订阅取消独立、10秒总预算、改源/停用/未来/过期/坏质量不得成功；captureUsers保护idle回收且viewer不误停，次路结束无snapshot后台。GET摄像头列表只投影只读LiveCameras.status，snapshotStatus与liveStatus分别表意。

## HA 长连接恢复边界

`lib/ha-realtime.js` 复用代际隔离定时器：握手/鉴权10秒、设备事件订阅确认10秒；鉴权后每20秒发应用级ping，10秒内无匹配pong则断开并指数退避重连。`authenticated`保留鉴权兼容语义，`eventsReady`仅在设备事件订阅确认后成立。前端实时标识读取后者；REST探测与长连接健康分别判断。目录来源核对与原授权屏障保持，权限拒绝不盲目重试。

## 设备展示反馈与摄像头旧帧所有权

`device-feedback-policy.js`为无副作用共用展示策略（浏览器与CommonJS），由控制器、页面和`home3d/device-action-feedback.mjs`消费。DeviceControls保留完整phase、startedAt、settled与回读结果，1500ms提示定时器仅重投影，不重发设备请求。已确认状态不转成旧成功警告，真正异常和权限约束保持。

`camera-preview.js`独占最多一张最大边960像素的内存canvas；不是服务端快照、不写磁盘、不用于推理。重连先完成旧图清除屏障，再以本次播放可解码像素与后端新鲜度共同判定ready；快照固定接收时原帧时间并计入传输/解码时延。保留层继承画面裁切与比例。`room-live.mjs`在暂停时清位置控件/guard，无旧帧显示空态。

CameraLivePool为当前配置摄像头维护有界的随机sourceGeneration，内部来源fingerprint不外露；主与选中摄像头状态统一使用该值。正常流重启不轮换，配置变更/启停/删除清旧来源，权限失败立即撤销图像与控制。

## 家庭空间导航与窗帘实体（2026-11-20）

`family-navigation.js`为纯选择投影和前端桥接，canonical沿用shell中的空间选择与view，不新增数据库或家庭配置。空间用稳定HA id，几何用layout roomId；同名不建立关联，明确sources映射可解析HA区域别名。旧`#home/devices`/`#home/3d`继续路由到同一家庭工作区。全屋、未建模、多映射和未关联布局分别投影，不能暗选其他空间。

entry负责将工作区与shell桥接，RoomExperience保持媒体来源/代际所有权，App保持对象选择和编辑。家庭shell下对象选择/关闭详情不等于清除空间导航，只有显式全屋选择退出房间上下文；编辑和点位未保存保护在改变视图/空间前执行，旧已移除对象控件必须通过scope/序列/连接状态复核。

`home3d/cover-state.mjs`只读解析HA位置/运动/可用性并共用窗帘样式分类，objects/scene/flat-scene负责实体与显示过渡。双开帘和卷帘共用0合100开语义，未知/过期/不合法百分比不画假开度；运动事件不能推测终点。插值只连接两个真实已知目标，减少动态效果时跳到目标。推断位置仍为示意，尺寸、碰撞、预算与用户axisScale/颜色/角度保持；无空间容纳实体时保留类型标记。


### 表现层取景状态

HomeScene 的 focusedRoomId/viewFraming 只记录相机表现状态（房间、全屋、手动、设备），不写布局/HA 归属。roomFrame 复用纯 frameCamera，根据房间 world corners、高度与实际 aspect/FOV 取景；ResizeObserver 委托 resizeViewport，累计宽/高变化超过 20% 时仅重框自动视角，显式 fit 恢复全屋。该状态不构成新的家庭空间身份。


### 地板外观与窗帘运动示意

HomeLayout.floorCatalog/floorAppearance统一地板材质和默认基色；decor.floorColor为可选六位hex，null清除自定义色，旧decor不强制新增字段。App沿原commit/applyProperties/undo/save持久，不新建设置存储。Objects纹理用选色作基底与白色sRGB材质，Flat用同一解析和纹理语义；Canvas样式restore后重建房间path再画边框。

coverMotionEvidence仅判断有限时效内的opening/closing；solid帘布只跟随coverState实测fraction，motionPanels是可辨识的半透明虚线方向层。Scene现有帧循环注入now及生产时效，不增后台timer；停止、过期、未来证据与reduced-motion清除示意。选中实体帘布使用44px控制点，名字和实测开度在既有详情中。


家庭页目录恢复复用既有15秒刷新循环。只有可见home/spaces读取目录，3D沿原轮询不重复，页面恢复可见时触发同一入口；手动与后台共用在途Promise，失败保持未知。此机制只恢复展示，不重授HA来源/自动化权限，不修改token或设备状态，不能代替常驻进程网络可达性验证。

默认Owlnest架构（prepare/buildPlan/attach）和Detail增强地面也必须消费统一地板选择，不能仅在fallback floorMaterial实现；旧默认颜色保持、plain不生成纹理、显式自定义色不被增强层覆盖。


### 窗帘动作与状态标签

DeviceModel.describe统一cover动作disabled/disabledReason和positionLabel；inlineActions传播可用性，command/quickActionAllowed在执行前再次校验。movement先于旧端点，静态open无数字不视为全开；最近回报数值不被运动文案或前端时间预测改写。各渲染器保留相同顺序的按钮并更新标签及disabled。DeviceControls锁控必须合并状态禁用，不能在busy结束时无条件重新启用。

反向仍使用原HA受限手动链，禁止并发在途开合；仅在显式反向前的只读刷新确认正在运动时允许替代旧未完成目标。preflight捕获operationEpoch和pending对象，异步返回后若已变化或busy则拒绝旧续体，不能删除新pending或重复派发。


### 实时事件到帘布绘制

Home3d SSE按HomeState已提交的设备事件立即输出，current_position变化即使state不变也继续转发；不等待目录轮询。catalog及SSE的live要求authenticated与eventsReady同时为真，不能用仅认证状态冒充状态订阅确认。实体开度仍只从HA来源读取。

HomeScene设备drawer期间10FPS继续状态帧，暂停Orbit enabled/update与camera tween；其它任务dialog仍暂停。tick传递真实positionDelta与now给实体插值，旋转/方向示意保留安全delta cap；低FPS首帧可直接收敛到已报告目标，不推算未报告位置。

## 家庭动态展示投影

lib/household-context.js在保留recentChanges契约的同时生成activityChanges。分类读取事件属性优先、目录属性兜底；白名单仅产生展示摘要，不改变HomeState/ledger、身份判定、授权或Agent history。连续数值按设备、指标、单位、来源合并，报警与离散方向变化不合并；前端HouseholdContextView优先使用activityChanges，空数组不回退到原始噪声。新增展示字段不参与Agent依据失效签名，不额外触发模型。

## 本地更新备份边界（2026-11-20）

私有本机部署辅助流程与产品启动分开：既有过量副本来自辅助更新流程每次完整复制运行数据，不是正常HTTP查询或Git工作副本。更新前验证冻结包；当前代码内容一致且健康时跳过更新和备份，显式重启才例外。真正更新时采用同卷copy-on-write快照，不允许克隆失败后静默退回大型完整复制；停服前检查卷、余量、克隆能力并预开回滚日志。备份保留SQLite及配套WAL，须在服务停止后捕获，不能只拷贝主库。更新失败恢复原代码与原私有路径，并记录恢复PID。

同卷快照能降低新增物理占用，但不是异地容灾；后续写入仍会占空间，逻辑大小也不代表独占物理空间。既有副本不能凭目录名自动清理；须保护运行中的配置、数据、代码及打开文件引用，按明确保留规则审阅删除。不能把正常数据迁移所需备份取消，也不能删除家庭历史来伪装解决备份问题。私有路径、凭据及审计清单保留在忽略目录，不写入公开文档。

## 3D空间感知显示链路

HomeState及既有空间融合负责真实观察和在场语义；只读household-context携带occupancy.phase、freshness、observedAt和expiresAt。HouseholdContextView向App同步全屋上下文，选中房间只影响详情，不缩小场景状态范围；既有秒级新鲜度tick驱动本地降级，不新增高频HA/模型读取。Scene/FlatScene使用相同纯显示策略，按布局房间与空间来源匹配，编辑/后台/失败时停用或降级；感知层不修改RoomLighting或设备状态，不创建新的事实与控制源。

### 3D 状态反馈与显式布置（2026-11-20）

`home3d/device-change-feedback.mjs` 仅管理新鲜设备状态变化的短暂展示，初次载入、隐藏、重连及来源切换均重新建立基线；无网络请求与执行权限。`household-context.mjs` 复用 `spatial-presence.mjs` 汇总空间证据，运行记录点击仅定位。

`home3d/default-furnishing.mjs` 复用现有模型占位与门洞通行约束生成本地候选，预览采用后进入布局撤销栈；照片方案复用现有审阅流程。空间名称仅推荐用途与地板，不自动授权家具预设。`scene.mjs` 与 `owlnest-scene.mjs` 在浏览时原位调整墙体剖切，避免导航结束时重建整套几何与重新加载模型。

### 设备查找与模型解析（2026-11-21）

`display-policy.mjs` 的 catalogPage 复用设备清单完成多关键词 AND 搜索，已放置范围排除隐藏项；`app.mjs` 的查找仅选择和聚焦，不执行设备。`device-presentation.mjs` 的 resolvedDeviceModel 统一显式样式与 HA 结构化默认类型，objects 和碰撞尺寸使用同一结果。

### 布局编辑与观测刷新（2026-11-21）

`home3d/layout-id.mjs` 仅生成布局对象UUID：优先randomUUID，局域网HTTP回退getRandomValues生成UUIDv4；无安全随机源失败保留输入。`object-dialog.mjs` 与 `furniture-editor.mjs` 共用，不用于会话或授权。

尺寸修改提交布局后仅刷新画布及工具，`furniture-size-editor.mjs` 原位同步三轴与范围，不替换正在编辑的输入节点。`scene.mjs` 与兼容平面视图提供 `refreshObservations`，对同值新观测原位更新窗帘依据，和实际状态变化的几何更新分离。

### 户型候选歧义与实验边界（2026-11-21）

`plan-recognition.mjs` 的混合命名保留本机 recommended/reason/conflictsWith；允许正确父轮廓包含被排除的内嵌框，拒绝未解决的重叠。真实Worker栅格回归验证此边界。

`plan-wall-evidence.mjs`、`plan-image-region.mjs` 和 `plan-evidence-merge.mjs` 为未接入默认路径的候选研究模块，暂不列入公开静态资源或部署清单。独立测试保留彩色大块、孤立完整中性框、部分共线重叠、自交、分离墙网和坐标逆变换反例；不能把这些单元测试当作真实户型准确率。

### 户型实验代码隔离

多分量ROI、彩窗线证据和候选合并的研究实现位于 `test/helpers/plan-experiments/`，仅由合成验证加载，不进入公开静态清单或默认Worker。正式 `home3d/plan-recognition.mjs` 保留整图结构基线与候选歧义过滤：有视觉模型时保留完整房间为待核对草稿，唯一且高度吻合的本机完整墙线才精修边界；模型缺失时本机链路独立运行。两个坐标轴分别映射图像与物理尺度。`home-plan-understanding` 在明确图纸发送授权后执行整体理解及同图复核，两轮分别记账、共用120秒截止和授权/布局修订保护；`plan-closed-regions.mjs` 只恢复闭合操作吞掉的原始闭轮廓，不接入上述补线实验。后续接入须通过真实参考与合成反例对照；不能因模块测试通过就启用。

### 原始闭轮廓恢复的模块边界（2026-11-21）

`home3d/plan-closed-regions.mjs` 是结构识别Worker的纯几何辅助模块，无网络、存储或任务生命周期。主检测器传入已筛选的原始/闭合轮廓、原墙掩膜及既有包含/正面积重叠判定；辅助模块不修改输入，只合并有连续共墙支持的原始轮廓。横跨墙体逐像素检查，沿边要求连续支持；短距离也不能跳过白缝。保留对象来源便于原始嵌套检查，限制总候选60。仅结构profile接入，其余手动profile不变。静态路由和预览资源清单显式登记该依赖；研究性门窗补线仍只在测试目录。无数据格式或迁移变化，回滚使用前一完整资源包。

### 实色窗带的有界补充（2026-11-21）

正式Worker新增纯辅助模块 `home3d/plan-window-evidence.mjs`，仅在结构profile内调用；无网络、存储或生命周期。局部颜色一致性分量先检查细长程度、两端共线墙锚点及单侧近白背景，再经主检测器传入的 `acceptSegment` 判定；拒绝发生在写mask和预算计数之前。主检测器先计算中性基线（包含 `recoverClosedRegions`），用已有正面积重叠判定阻止候选窄带穿过完整空间。只在存在获准新增像素时重新分割；非结构profile不变。

原图不改，候选数量/新增面积与原60空间上限分别约束；私有参考不加入生产或公开测试。彩窗通用方向扫描、虚线自动补墙、高清ROI和候选合并仍为研究，不默认启用；此前测试辅助原型不作为正式模块依赖。静态服务和预览清单显式包含新模块，回滚前一完整资源包，无数据迁移。

### 本地轮廓核对的独立视图模块（2026-11-21）

`home3d/local-plan-review.mjs` 独立拥有候选校验、单一选择集合、内嵌冲突、取消重开与采用时布局版本检查；不再把本地任务类堆在语义模型任务文件。`semantic-review.mjs` 保留兼容导出，应用直接导入本地模块，无循环依赖。新纯视图组件 `plan-review-canvas.mjs` 只处理SVG坐标变换与输入，选择必须回调原任务choose，状态仍归本地核对实例；dispose及task generation使旧事件失效。

同一task保留SVG与视口，仅同步选中/禁用/ARIA；新task重建并释放事件。视口是任务临时状态，不写布局数据库；不调用模型、工作任务或设备。静态路由和预览资源清单显式登记组件，无新配置、权限或数据迁移；回退前一完整资源包即可。

触屏状态仍由 `plan-review-canvas.mjs` 的单次mount持有：指针Map、拖动/双指快照和捕获集合只管理视口；双指以初始逆CTM、中点和距离计算，二转一重新锚定。只在SVG订阅，不设置全局触屏监听。隐式子轮廓capture转移和已结束指针leave均不可取消其他活动手指；辅助技术detail0且无pointerType的激活继续走choose，普通手势点击抑制。状态随任务销毁释放，无布局迁移。

### 家庭接入展示与来源版本（2026-11-21）

`home-onboarding.js` 仅决定首次接入提示与已有画面的展示，复用既有设置管理入口；不持有连接秘密、不调用模型或设备。主工作区安全读取 `/api/settings`，与设置页面共享在途读取。`PUT /api/settings` 成功响应的 `sourceChanged` 来自服务端规范化配置比较；`affectedAutomationCount` 为实际撤权列表数量，无法可靠确定时为 null，保留 `grantsInvalidated` 兼容字段。撤权仍先于配置持久化，未知或失败不能解释为零影响。

主工作区用来源 epoch 隔离切源前的目录、配置和家庭状态读取，旧成功/失败均不能提交新观察。目录和配置在同一 epoch 内继续请求去重，promise 清理由自身身份保护，旧 finally 不清理新请求；不引入新的定时器。此版本号仅用于前端观察一致性，不代替后端定义版本、授权范围或执行前重核。

`ha-connection.waitForRegistry({timeoutMs})` 是按连接generation隔离的一次观察等待，ready只在当前注册表通过reconciliation.accept后成立；不以可信pending的sourceReady代替注册完成。停止、切源、拒绝和超时清理等待者；最大deadline1000毫秒，无新轮询。只读catalog使用800毫秒预算，完成后重新捕获空间版本；REST-only回退携带directoryPending，既不缓存为已完成目录，也不被context快路径复用为新鲜事实。入口只传递依赖，不包含新业务逻辑。

### 照明会话的独立收尾责任（2026-11-21）

`lib/services/lighting-session-lifecycle.js` 通过显式依赖管理可靠无人后的既有会话关闭，不负责规划、偏好查询、动作分派或授权；导入不启动任务。`household-care` 的普通评估和仅收尾调度共用同一终止条件。计划编辑清除runner后，内部事件/reconcile仍可为未结束会话调度该helper；没有激活或runner时helper之后立即继续下一项，不进入evaluate。保留原会话空间/开始时间/模式/计划版本及原60秒可靠无人条件，不通过体积门限修改容纳新业务。无持久化schema变更，回退沿用原有数据合同。

### 总览占用视图的同批投影（2026-11-21）

只读catalog复用一次HomeState快照返回根householdRevision及每空间occupancyEvidence；旧occupancy字符串与证据同源，保留兼容。映射沿既有registry唯一ID/名称规则，歧义不串房，证据原时钟、冲突和到期原样保留。HomeOverviewState（home-overview-state.js）仅选择视图批次和精确空间投影，不成为另一份家庭状态存储，不读网络、不启动定时器、不持有身份偏好。主页面复用原15秒同步，loadEnv不再独立写人员摘要。具体批次排序使用客户端请求序、sourceEpoch/sourceRevision及同源revision；源时间不用于伪造证据新鲜度。

总览DOM写入责任收敛：renderRooms在有结构空间时用同一批次/渲染时刻写家庭headline、摘要和房间卡片；renderCameraScopeStatus仅在无结构空间时写明确画面范围的视觉fallback。fresh/stale/paused/error视觉回调均不能覆盖家庭事实。overviewStatusSource只是space/camera/none展示责任标记：最后空间消失时清除旧空间结论，不能恢复之前的画面或房间状态；新的真实回调可重新接管，不引入第二份家庭事实或订阅。

### HOME-ENV-FACTS：目录与展示环境投影

目录的occupancyEvidence和environment复用一次严格空间连接，来自同一HomeState快照；environment保留原值、单位、来源和时钟，空值不触发另选源。home-overview-state.js仅负责批次选择、指标有效性及兼容单位汇总，既不写家庭状态也不选择备用传感器。index-world的renderRooms是顶部环境数字与房间卡的共同写入者；loadEnv保留旧统计请求兼容，不再写这些DOM。lib/services/environment.js原API统计合同未改，不能把它与每空间可信事实当作同一种统计。3D原只读投影与自动化选源不变。

### HOME-LIVE-FACTS：只读事件展示链

现有/api/home3d/events增加独立facts类型，保留connected/context/device以兼容3D消费。合并器负责订阅、固定截止合并、权限/来源复核、背压和连接清理；所有依赖显式传入，导入不创建连接或计时器。事实投影复用目录的严格空间连接和同一HomeState快照，不增加数据库、缓存真相、HA或模型读取。

浏览器生命周期控制器只消费已绑定目录sourceRevision的事实，配合本地sourceEpoch、stream实例及householdRevision隔离旧回调。陌生来源先拒绝，必要时有界触发原目录核对；不得按消息到达时间授予新来源可信度。展示继续通过applyOverviewFacts及renderRooms，同批更新环境与占用。sourceReady表示来源核对，不代表WebSocket eventsReady；连接心跳不能刷新原证据时钟。

首页移除loadCore及15秒回调中已无展示消费者的loadEnv请求；旧环境统计API和服务端历史采样保持。房间卡片内容相同时不重建DOM，实际变化仅恢复原房间入口焦点，不抢占其他控件，避免实时更新增加操作成本。

### 图纸几何评估与候选任务续用

lib/home-plan-evaluation.js的geometryMetrics与原名称匹配字段独立，复用Hungarian一对一匹配：仅IoU达门槛的边参与，最大达标数量优先，再最大总IoU。保留旧有效输入与旧字段语义，非法IoU门槛在栅格前拒绝。重复显式ID保持兼容，以原输入索引补充审计，不冒充ID唯一性验证。semantic-review及离线HTML/CLI报告使用新统计并对旧报告保守回退。该模块不采集图像或调用模型，不写布局。

LocalPlanReview任务的基线只在原App明确采用且commit成功、结果严格等于本次validated layout后推进；advance校验同一accept结果对象、接受ID快照、原候选几何、任务及前后基线。保留preview/viewState，重核新增重叠与容量；任意额外手改或撤销不自动重基线。commit显式返回成功/失败，不将“layout已赋值但后续渲染失败”误当可继续推进。该任务状态仅为本次核对会话，不是新布局存储或权限来源。


### ROOM-OUTLINE-EDIT：局部草稿与几何门禁

room-outline-model.mjs依赖显式传入的Model，提供无IO的insert/remove/move。增删点按原开口物理中心重映射墙序，经过原validator量化后再次验证中心，不能安全表达时拒绝。邻室世界轮廓按全部顶点及交点高度分段，使用扫描截宽积分计算交叠面积，支持凹形及旋转；每邻室新交叠面积不得超过原值+1e-7m²。

room-outline-editor.mjs持有一次任务局部草稿和交互状态，App只在明确应用且基线一致时提交一次原布局草稿；无后台保存、不调用HA或模型、不生成新的空间存储。编辑器样式使用可门户化的独立class，任务生命周期复用HomeUI。


### LOCAL-PLAN-CANCEL：单实例可取消识别

plan-detection-task.mjs通过fetch/createImageBitmap/createCanvas/createWorker及计时器等具名依赖管理本机图像任务，无导入IO。单一generation配AbortController覆盖取图到Worker；finish只结算一次，清理计时器、Worker与Bitmap。取消立即拒绝；不可取消解码迟到时关闭Bitmap，不创建旧Worker。输入图片路径固定同源前缀并编码标识，不接受外部URL。

App持有一份任务实例，识别按钮、setActive(false)和pagehide共用cancel；本机识别及混合refine分别以attempt围栏保护各自外层await，底层资源只有一份。普通错误仍就地提示；AbortError不变成失败告警。既有布局/图纸守卫、核对后采用及保存机制保留，SemanticReview只对明确取消静默返回，不吞普通失败。此模块不控制云端任务或改变大模型开关。


### CONTEXT-LEASE-IDENTITY：显示期限与后台身份栅栏

lib/household-context.js仍为无IO只读投影。设备、HA人员、身份观察和活动保留原时钟并给出有界展示期限；房间身份依赖exact事件及唯一空间映射，过期matching事件保留原期限用于降级，不从裸spaceId或新HTTP时间恢复。活动增加原freshness和expiresAt，避免前端永远过滤掉真实活动。

household-context.mjs的contextFactFresh独立校验逐事实时钟，render捕获一次now；占用直接复用spatial-presence，包含非法显式期限拒绝。HTTP checkedAt只表示本次读取是否可用，不成为事实时钟。无新事实库、轮询、采集或设备写入。

lib/services/lighting-identity-fence.js封装读取权威identity.resolve并核对confirmed/member/revision的谓词；household-care评价和派发使用同一捕获身份，runner版本仅WeakMap实例状态，不持久化第二套身份。已认领仍不重试，真正无人后的收尾保留。此包包括实际执行拒绝逻辑修复，不能归类为仅UI变更。


### 偏好读取与派发连续性

`services/preference-continuity.js` 是由入口创建的限制性实例：账号偏好写入经 HTTP 命名依赖传入同一请求包装器，照顾服务接收 `getPreferenceRevision` 与 `readCurrentPreference` 两个窄接口。成员写入代际与在途计数只存在本实例，不保存另一份偏好、不授予权限；构造与导入不访问数据库。默认内嵌存储延迟按需读取已有 core，远程模式明确返回不支持同步读取。

`services/lighting-preference-fence.js` 将已有身份检查、偏好版本和上述代际绑定到一个照顾任务，复用最终运行派发与动作证据检查，并处理未认领 runner 的失效重评估。授权、共同暂停和 canonical 运行存储仍由原所有者管理，不修改数据格式或撤销已有授权。定制内部读取器不隐式访问家庭数据库；生产入口显式注入两个连续性接口。

只读家庭事实 SSE 使用每个连接从1递增的 `factsSequence`。它与家庭事实 revision 分工不同：前者容纳同一事实版本内的空间映射更新，后者继续拒绝旧家庭事实。客户端每连接校验序号，原生重连重置序号游标，保留来源/生命周期隔离；相同事实内容不重复应用，原始观察期限不变。没有发送内部 registryStamp 或增加 HA 查询。


### 手动建房与布局重读

App复用layout-id的安全UUID提供者，失败由新增任务组件就地呈现。room-drawing-tools.mjs仅持有任务控件与回调，按当前drawing状态更新，不写布局、启动监听服务或发设备请求；App的退点、取消和完成方法是按钮/键盘/历史入口共同路径。完成先按原G合同验证并提交一次，再清临时轮廓；提交后的视图失败保留已建立布局并准确提示。

layout-reload-fence.mjs是每个App实例的纯读取票据，捕获layout/saved/undo/redo序列并检查当前busy、pendingProperties、drawing和outlineDirty；成功新票使旧票失效，工厂构造无IO。App在确认及GET完成后复核，不锁住整个画布，也不新增存储或恢复格式。


### 灯光预算与相机远景

RoomLighting把有效active按room.id分桶；原3/6槽位仅服务精细footprint，材质响应使用本房全active，不每个mesh扫描其他房灯源。原类型、范围、亮度、新鲜度、半秒淡出和颜色上限保持，没有新增THREE.Light或阴影资源。材质范围计算为Σ(mesh_r×light_r)，合成CPU样本与物理设备FPS分开记录。

HomeScene.updateCameraAtmosphere在布局变化缓存房间完整层高、世界模型和旋转底图包围盒的8个角点，排除外部ground base；相机变化仅更新8角距离，雾从最远几何后开始，far覆盖有效范围。fit/focus/top/resize/controls/tick共用，不通过移动家庭或执行设备解决可见性。非法near在任何写入前拒绝，非有限far可恢复，布局缩小不永久保留巨大far。

### HA电视媒体边界（2026-11-21）

`lib/http/ha-media.js`在既有household路由组装处创建实例，显式注入当前config、accounts和haRequest，不改入口业务职责。`lib/routes/ha-media.js`仅暴露state、browse、resolve、play及preview；`lib/services/ha-media.js`持有绑定账号/实体/HA来源且有TTL的随机选择票据和有界目录缓存；`lib/adapters/ha-media.js`使用当前HA认证WebSocket浏览/解析媒体，复用既有REST连接状态读取和play_media。

客户端只传已浏览内容的opaque票据，不能提交任意媒体URL、原始content_id或服务名。每次等待后和发送前重新校验当前管理员及HA来源；公开接口不提供prepare-play。一次播放票据在发送前消耗，失败不自动重发；不进入自动化授权或改变观察模式。原设备控制路径继续有效，权限未扩大。

HA同源预览仅接受`/media/`或`/api/media_source_proxy/`下MP4/WebM，拒绝跳转、凭据URL和编码穿越；独立Jellyfin静态流使用下述认证解析与协议/地址验证路径；固定范围流每次最多8MiB，流块重新校验登录、来源与有效期，背压转发。令牌、签名地址、封面URL与原始媒体ID不返回前端。浏览器关闭/切换时取消在途请求并释放video/VideoTexture；媒体选择与预览均不调用大模型。

Jellyfin独立媒体代理补充：仅adapter自身认证resolve返回对象可进入preparePreview（对象身份、原实体内容ID、来源与短时钟绑定）。独立Jellyfin目标验证精确媒体GUID/静态路径/查询键、同prefix Info/Public协议标识、DNS地址集与固定连接IP，拒绝危险地址、穿越、跳转及DNS重绑定；不转发HA Authorization。浏览器仍只收到账号/实体/来源绑定opaque票据。renew只接entityId/previewToken，原地延长未过期记录，最长自签发4小时，不解析新地址、不取流、不执行设备。


统一对象外观：`home-appearance-model.js`导出无IO的纯schema；浏览器全局名`HomeObjectAppearance`，与原主题`HomeAppearance`隔离，HomeLayout统一暴露Appearance与派生mesh resolver。canonical家具/设备写appearance.type/style/material，不存旧model；Node/browser读旧26/20款归一化一致。renderer接只读mesh投影，自动布置去重、尺寸标定、照片生成碰撞、复制和Agent家具事实通过同一resolver。

`home-device-identity.js`只管显示名与明确灯功能外形；不修改entity_id、capability或服务域。nameSource追踪默认/自定义，缺省旧值不擅自补成custom；实际开关灯仍使用switch既有控制，不新增light亮度能力。

布局存储加载时纯内存迁移，首次canonical保存前通过原子写保留旧原文一次快照，失败不会替换布局；revision并发保护保持。exportLegacyAppearance按当前款材回转旧model枚举，迁移/导出都保坐标/非等比/颜色/隐藏/关联，回滚不能让旧validator直接读取不认识的新字段。


### 户型图真实证据闭环（2026-11-21）

户型服务复用浏览器纯墙线检测，新增受限PNG/候选编号/分图/选择适配器；几何来自本机候选，模型仅按编号核对名称和空间用途，不获得HA清单或运行布局。候选分图512px、每页最多16项，保留分页；模型输出不能改写候选墙线。无完整本机证据的自由轮廓保留推断标识。图像像素简化与物理标定分开，canonical毫米量化容差只用于模型共享边，不扩张真实相交许可。

`floorplan-model-request.js` 提供仅端点生效的连接竞速，保持原域名证书验证，只有胜出socket发送一次POST。服务仍持有授权、版本、总截止时间和记账边界；无完整响应也记录未知用量，不自动重试收费调用。新虚线外边界模块登记为受审静态资源，私有真实图和评测资料不进入发布包。

门叶与单区域闭合恢复仅为后端识别任务的补充证据；默认Worker路径保持结构墙线策略。多分辨率/深凹融合不以房间数取胜，受保护差集清理前后均校验；源外像素化误差与墙语义区分。统一发送前清理PNG元数据与隐藏透明RGB；不支持的输入拒绝，不能原图回退泄露。识别版本为附加字段，旧布局/草稿不强迁移，整包回退兼容。


### 多布局持久化与兼容头（3D-LAYOUT-SCHEMES）

`home-layout-store.js` 继续是所有布局写入的唯一入口，`layout.json` 保持当前方案的兼容头；`home-layout-schemes.js` 管理有界的私有 `schemes.json`，存放具名布局及素材引用。方案管理不创建第二套 HA 目录、设备状态、个人记忆或执行权限。原有布局在内存里成为首个方案，首次明确写入前不迁移磁盘内容，并保留原始格式文件 `layout-before-schemes.json`。

切换、另存、改名、删除和普通保存均经过同一个布局版本冲突检查。跨 `layout.json` 与方案目录使用 `scheme-transaction.json` 恢复日志，校验提交前后的内容哈希；重启只完成一致的未完成提交，未知或不一致数据拒绝继续写入，不将单文件原子重命名描述成跨文件事务。照片生成同样通过方案另存，不能绕开旧方案保护。

离线备份和恢复需匹配保留 `home3d-data` 整个目录，包含方案、当前兼容头、未完成恢复日志及所有引用底图；现有 `scripts/data-admin.js` 已按目录整体处理。回退到不支持方案的旧程序前停服务，保留完整新目录备份，将迁移前原始布局恢复为兼容头，并将方案/日志移出旧程序数据目录；重新升级需恢复同一套匹配备份，不混用旧头与新方案目录。

`layout-schemes.mjs` 使用共用任务弹窗管理列表和命名；独立只读场景预览，不替换主场景、草稿或撤销栈。异步读取、切换与保存需检查原草稿及页面代次，失败保留输入。方案文件不通过静态目录公开，HTTP 管理入口沿用实时管理员会话复核和请求体限制。


### 组合沙发款式

`home-appearance-model.js` 将左右贵妃位收敛为 sofa 的 chaise_left / chaise_right 款式，材质保持 fabric。`chaise-sofa.mjs` 只构造本机米制程序几何，`objects.mjs` 接入既有摆放、三轴比例、角度、材质配色及销毁流程；布艺微纹理通过粗糙度着色完成，不申请纹理或每帧资源，不改变设备控制。现有添加与编辑界面从共享目录获得选项，不新增重复编辑入口。

斜转角由 `angled-sofa.mjs` 提供，wood/marble 边几与布艺主体独立着色；`Appearance.updateFurniture` 是显式类型/款式/材质变更的共享规则，非斜转角不接受组合边几材质。界面将旧版 fabric 的默认大理石映射为显示选择，不因读取而改写保存值；标准布艺、木质/大理石边几投影均可重新导入。

### 有界的本机真实感增强

`room-environment.mjs` 在HomeScene构造时生成一次固定128px PMREM环境，立即释放临时烘焙资源，保留环境目标至场景销毁；详情增强先恢复基础环境，再释放基础目标。没有逐帧或按布局重新烘焙。Owlnest适配接受显式注入的floorMaterialFactory，沿用objects.floorMaterial，为默认建筑和兼容路径统一地面表现；地面UV按房间局部米制投影，不能通过改动几何或静态供应商代码实现材质提升。工厂失败保留原建筑材质；HA灯光服务、执行权限与布局持久化不参与变更。


空间动态的显示层按已保存空间关联过滤占用证据，再使用相同新鲜度语义生成限长的具体空间摘要；成员HA位置明细进入展开层，不参与替换空间占用结论。此调整不修改传感器融合、事件过滤、模型调用或设备执行机制。

media-wall.mjs通过THREE与石材工厂显式注入构造程序化几何，objects仅负责接线；canonical tvstand.style=media_wall投影为media_wall网格，旧standard不变。Owlnest不将其替换成普通柜体GLB，自动电视柜托架不把整墙顶部作为支撑面。家居照片和实际布置只在私有本机方案中保留。

电视安装字段由共享外观模型管理：appearance.mount=wall|stand，缺省stand；auto或标准电视接受，其他显式外形拒绝，外形切换通过统一updateDevice清除不兼容值。存储、旧格式导出和G验证保留字段；几何与deviceModelDimensions同步区分无脚/有脚，柜面定位强制standing形状计算。安装UI复用现有属性应用、撤销和布局保存，不触发HA执行。

soft-furnishings.mjs提供纯THREE参数化软装几何；decorative-lights.mjs提供灯具结构，lighting.syncLightDiffuser统一真实灯扩散面状态。objects是唯一装配点并释放未使用材质，scene刷新观察时更新灯状态引用，逐帧tick只更新材质参数，不重建模型或发设备命令；新款式不被通用GLB覆盖。安装、比例、HA身份和执行控制继续沿现有模型。


3D房间连通由 `home3d/opening-model.mjs` 提供纯几何与原子布局变更，`home-layout-model.js` 负责存储校验；Owl适配、兼容3D和平面视图消费同一开口事实。近邻派生去重及地面接缝不改变房间身份或设备许可。家具细化在 `bedroom-furnishings.mjs` / `utility-cabinet.mjs`，通过 `objects.mjs` 装配并复用原编辑、尺寸和资源生命周期；不得用外观类型授予设备操作能力。

3D Home 实景组件：home3d/laundry-furnishings.mjs 提供可复用叠放洗烘和洗衣池柜体，home3d/drying-rack.mjs 提供明装/隐形安装示意；外观目录的 airer 独立于 cover，历史外观纯规范化兼容。实际控制与许可仍由 HA 实体和现有执行链拥有，模型模块不发指令、不采集、不调用模型服务。固定落地玻璃及可选推拉门扇数由共用开口模型投影到两种渲染器。

3D Home display-cabinet.mjs 提供可着色柜框与固定烟灰玻璃/内饰，复用 bookcase.glass 款式；media-wall.mjs 负责独立电视外的石材、柜体与展示槽。门 finish:concealed 由现有纯开口模型兼容并投影到两种渲染器，保持标准门与控制授权不变。

## 摄像头动态目标位置：本地实现（2026-11-25）

该能力已接入独立的本地检测、可视化安装姿态自动映射、可选地面精调、短期轨迹及 3D 渲染链。原有 `Vision` 仍负责低频语义分析，不为每帧追加云模型请求；照片物件中心与摄像头安装位置都不直接充当地面坐标。

- `lib/lifecycle/room-media.js` 显式组装并启停本地检测服务，`lib/adapters/local-object-detector.js` 惰性加载可选 `onnxruntime-node@1.31.1`、`sharp@0.35.5` 与 SSD MobileNet v1 或通过`HOMESENSE_DETECTOR_FORMAT=yolox_raw`和模型路径显式配置的官方raw YOLOX ONNX模型。`local-yolox-detector`处理固定416/640的BGR浮点输入、填充还原、person/cat/dog筛选与重复框抑制；结构视角参考始终来自整幅画面。CPU 检测只接收既有采集链的新鲜帧，输出有上限的 person/cat/dog 检测框；不识别成员，不调用设备，不让每个浏览器分别推理。
- `lib/adapters/camera-spatial-frame.js` 复用健康实时帧；HA按需帧通过既有CameraRegistry.frame取得，RTSP沿用LiveCameras.capture。JPEG仅在内存缓存，3秒健康、5秒主动清理；纯HA快照回退约3秒一帧，不能视为2Hz。来源切换后等待旧HA任务排空，禁止新请求加入旧Matrix.pending并把旧帧重新贴为新来源。
- `lib/services/camera-spatial.js` 为每个来源维护有界单任务与内存短期轨迹，按 500ms 调度、全局至多两个摄像头任务，无过期任务积压。来源版本、固定来源指纹、帧时间、帧签名及本地观看租约在异步返回后重新核对。实际单镜头频率取决于镜头数、采集和硬件，不承诺所有设备同时达到 2Hz。
- 摄像头配置保存 `spatialPose:{version:1,roomId,x,y,z,yaw,pitch,hfov}`。`lib/camera-pose-map.js` 为浏览器与服务端共用的纯几何模块：x/z 是世界米制坐标，y 是镜头离地高度；yaw=0 朝世界-z、yaw=90 朝+x，pitch 为正向下俯角。已知安装参数结合画幅比例，将检测框底部中心射线投到地面，不强制人工四点。只在明确关联的空间内给估计位置，拒绝截断足点、近水平/过远射线和跨实墙路径；透明玻璃或已标明通道可穿，未知开关状态的实门/隐形门保守阻挡。共享墙两侧若开口资料不一致会保守拒绝，需要核对户型。挂墙安装位置允许3cm边界容差，不能据此扩大目标房间范围。
- 安装姿态默认普通透视模型；鱼眼/非线性畸变不冒充精确投影。位置、朝向、高度、俯角或视场角配置变化进入稳定指纹，视角摘要检查仍沿用；不能自动猜用户没有确认的光学参数。`lib/camera-floor-map.js` 的人工对应点精调为可选路径，存在有效人工标定时优先使用。它以归一化画面点和世界米制地面点建立至少四点平面映射，拒绝共线、过密、重复、非有限与误差过大的对应点。标定绑定稳定摄像头来源和所选空间几何指纹；进程重启不强迫重新标定，换源、裁剪/比例、布局几何变化则失效。请求另有临时来源版本、布局版本及服务器签发的画面令牌，阻止旧编辑器提交。不同高度地面分别处理；未校准、超出可信画面范围、底部截断或空间归属冲突时不给坐标。
- `lib/camera-view-guard.js` 仅生成短小的边缘方向/强度摘要，不保存像素。明显结构变化立即抑制坐标，连续三帧可靠差异后要求重新校准；亮度变化和局部运动尽量不误判。低纹理、严重遮挡或细微云台变化不能据此证明视角稳定，不声称完整相机姿态估计。
- `lib/routes/camera-spatial.js` 在现有管理员边界提供受限状态、200ms 合并 SSE 和标定画面/保存/清除接口。 本地 ONNX 画面目标不再由云 AI 自动分析开关驱动：仅已授权、可见空间视图的有界 SSE 观看租约可续租本机采集/检测；连接、续租和写出均复核管理员权限，关闭、来源变化或撤权释放租约。没有观看者不持续采集；摄像头自身停用仍有效，租约不会更改 `config.perception`、恢复云模型分析或扩大设备执行范围。坐标与框只作短期空间观察，不写入长期身份或自动化权限。校准持久化由该服务单独负责，私有视角摘要不返回公共状态。
- `home3d/camera-spatial.mjs`、`camera-calibration.mjs` 复用共用任务窗口与原渲染帧循环。 新鲜目标观察可在对应实时镜头显示二维检测框和人数/宠物数量，即使未配置地面映射也可核实“画面中有人”；仅有可信映射的目标才进入三维模型。检测框须绑定当前镜头、来源、画幅与画面时间，新框不得叠加到暂停保留的旧画面上。匿名人形和猫狗共享低面数几何，复用目标、只更新变换与透明度；点击目标回到准确摄像头。隐藏页面断订阅/停渲染并释放本地观看租约；没有有效观看者时不继续采集或检测。新帧间插值不重建房间或家具，不猜测轨迹中的成员身份，不跨镜头擅自合并目标。

没有有效安装姿态或人工标定时只报告对应空间的人/猫/狗数量；有效位置三秒无更新淡出、五秒撤除，房间存在传感器的状态与之独立。来源变化、停用、权限撤回、观看租约结束、过期与视角不可信时清理或抑制坐标，不从坐标消失推导无人。图像仅复用既有媒体内存链，不为此新增家庭录像或长期轨迹存储。

安装：`ONNXRUNTIME_NODE_INSTALL=skip npm ci` 后执行 `npm run camera-detection:setup -- --data-dir ./runtime`；数据目录须与服务一致。公开模型安装器固定文件大小与 SHA-256。可通过 `HOMESENSE_DETECTOR_MODEL` 指向已安装模型；缺少可选依赖/模型时显示未就绪，不影响核心启动。

代码与隔离验证不代表真实家庭连续定位、所有摄像头畸变或 Docker 目标平台均已通过。当前具体证据与未验证条件以 `3D_HOME_ACCEPTANCE.md`、`QUALITY_REVIEW.md` 为准。


### 本地摄像头姓名展示

RoomMedia通过显式回调组合HouseholdCare.cameraIdentity能力；MemberIdentity复用现有本地登记特征、同意、有效账号和双帧匹配，展示路径与云感知开关及执行身份证据分离。camera-target-identity adapter按camera/source/匿名track哈希限定scope，内存crop→后台有界匹配→短期cache；CameraSpatial在每次快照重新验证generation/同意/成员和有效期后才输出公开姓名字段。人脸未完成不阻塞新坐标。原图不持久化，私有identityRevision不发客户端。前端人物和画面框共用trustedCameraIdentity过滤与TTL，纹理按目标复用/销毁。


### 机器人定位与建筑开口操作

vacuum-telemetry只投影有限结构化坐标/标准时间/地图标识与范围，禁止任意属性、URL、原图与秘密进入目录。home3d catalog增加服务端生成的opaque positionSourceKey，HA连接变化失效、重启稳定。vacuum-position复用CameraFloorMap四点几何，位置时间独立于UI心跳，读取投影前按原对应点重算映射并缓存，不信任客户端homography；HomeLayout只保存有界schema，避免核心库循环依赖。vacuum-visual只更新运行时mesh，保存布局仍保存参考放置，flat view和设备标记复用同一投影。

opening-editor复用opening-model双侧拓扑规则；opening-interaction拥有单次拖动的immutable base/预览/一次提交边界；opening-manipulator只管理池化Three辅助几何，不执行设备。Scene负责命中与指针，App负责选择、小面板、提交/撤销，详细任务使用同一apply方法。开口数组重排后按几何匹配保持选中，匹配精度遵守现有毫米/三位小数模型约束。

space-occupancy新增peopleConfirmed/targetKind及activity_only/presence_only，仅细化证据语义，不改变保守占用/离开确认和授权。家庭上下文透传给3D；新鲜来源可靠的本地摄像头只对显示增加正类证据，绝不据此制造无人或扩展自动执行权限。


### PERF1 渲染缓存（2026-11-26）
HomeScene 仅在物理姿态、切墙、布局、设备状态或异步模型变化时刷新阴影贴图；RoomLighting 缓存稳定房间的材质响应及光场，光照渐变逐帧运行，新异步模型最多 0.5 秒发现。标签锚点和尺寸按布局、文字与视口失效，跳过等值 DOM 写入，保留逐帧位置更新。缓存不进入布局持久化，不改变 HA 真值或执行链。


### 3D-PHOTO-EDITOR：组件与原子属性（2026-11-26）

`home-appearance-model.js` 维护共享类型与款式，`home3d/photo-furnishings.mjs` 提供 12 款有明确米制边界的本地模型，经 `objects.mjs` 复用现有渲染、配色与尺寸流程；不引入私人照片资产或设备控制语义。格栅采用实例化网格减少重复绘制。

`HomeLayout.updateProperties` 克隆布局后应用完整属性补丁，再进行最终校验；设备先处理目标空间默认位置，再应用显式坐标。`app.mjs` 收集表单后只调用一次批量更新；单字段接口继续复用该实现。非法标识、内部字段和无效最终布局不修改输入或撤销栈。

`model-placement.mjs` 对墙面装饰板及厨房吊柜复用墙边、安装高度、门窗避让和分部碰撞合同；InstancedMesh 使用实例联合包围盒，普通网格继续使用自身几何边界，保持预览与碰撞一致。


### 照片组件补充款式（2026-11-26）

共享外观目录在 wardrobe/fridge 家具类型下新增两款样式，经 PHOTO_FURNITURE 统一模型分支渲染；保持米制包络和分部配色，复用既有布局序列化，不引入外部资源或控制协议。轮廓角点校正、门洞配对与设备展示归属均使用原编辑能力，不建立单户专用的数据通路。


### 弧面高柜与水槽的几何合同（2026-11-26）

共享外观目录追加 wardrobe.rounded_end 与 sideboard.sink_base 两款，继续通过 PHOTO_FURNITURE 本地模型分支渲染。高柜采用 D 形挤出轮廓；水槽由台面边条、槽壁、凹槽底及曲线龙头组成，包络分别为 0.62×2.4×0.55 米、1.4×1.25×0.6 米（宽×高×深）。分部配色保留固定黑缝与金属表面，布局继续使用原有坐标、旋转与三轴缩放合同，无设备协议或权限变化。


### 3D 首屏读取调度（2026-11-26）

`Home3DApp.initialize` 并行请求布局与目录，先验证并渲染布局，经绘制机会后投影当前目录，重建设备场景、空间列表和标记。输入中的属性表单不因后台补全被覆盖，目录失败保持不可用语义，布局失败恢复可重试状态；不引入持久化设备缓存或新的控制权来源。`index-world.html` 在直达 3D 时将隐藏首页读者与字幕初始化后置至 `homesense-family-ready` 后的绘制机会，离开视图或超时可继续，监听器与定时器只消费一次。


### 局部人物位置证据与显示（2026-11-26）

`lib/camera-partial-position.js` 作为纯几何/时限辅助，由 `lib/services/camera-spatial.js` 在同一摄像头、来源、视角与匹配轨迹边界内选择可靠地面点、短时最近位置或上身粗略区域；现有 `camera-pose-map` 地面投影算法保持，复用其可见性判断。`positionEvidence` 只表达 method、原观测时刻与不确定半径，accuracy 仍为 estimated，不扩展身份与控制授权。最近可靠位置使用原 observedAt，严格少于 10 秒；粗略估计依赖新鲜人物、有效姿态、单房间和墙体约束，半径限定 0.8–3 米。

`home3d/camera-spatial.mjs` 验证方法、范围与时限，旧的无附加元数据地面轨迹保持兼容。估计轨迹使用共享虚线范围几何及独立可释放材质，标签与身份分离；近似轨迹不生成步态，方法切换重置动画时钟，后续连续地面观测才恢复步行。来源失效和过期仍沿用既有清除路径，不新增网络读取、身份识别或 HA 控制。

低分粗略估计使用有界的多帧证据：分数至少 0.5，至少 3 个独立相干帧且跨度至少 1.5 秒；重复帧不增加证据，沿用来源、视角和新鲜度边界。

真实运行已观察到 recent 短时保留路径，连续两次处理约间隔 3.4–3.7 秒，原可靠锚点未被续期；后续仍出现待定位。该证据不证明冷启动上身首次推算或长期静坐稳定定位已通过。

## 设备操作后增量更新

3D 模型指纹区分视觉字段与观察时钟；初次创建与增量更新共用同一指纹函数，观察对象引用单独刷新。RoomLighting 对未变化的房间几何复用材质副本及光束计算，几何或节点重建时仍恢复和释放旧资源。应用状态投影统一拥有详情重绘，标记查找按单次更新建立局部索引。

## 触控平板渲染预算

触控设备渲染预算按输入特征与尺寸推导，画布比率在 resize 时受像素总量限制。场景保留既有生命周期检查，静止时跳过 GPU 提交及标签投影；摄像头快照由目标姿态缓存判断阴影失效。RoomLighting 不再用时间累计强制每半秒遍历全屋，仅响应光照变化或显式材质失效。布局重建与异步模型完成已有失效入口，并提供 invalidateMaterials()，兼容既有材质置脏信号。

## 高清与操作后工作量

灯具几何与光学状态分离：几何未变时保留节点、材质和阴影缓存，仅更新可观察光学状态。灯光过渡使用缓存的材质目标，减少每帧对全屋节点重复遍历；几何及异步模型变更仍有失效入口。后台初始化若进入隐藏状态，等待重新可见并完成绘制后执行一次；周期 usage/perception/analysis 读取只在可见且初始化已启动时运行。已发出的请求不在本轮强制取消。

## 本机操作卡顿诊断

采样状态归 HomeScene 所有，未启用时不增加计时读取或计时器；活跃状态用轻量 getter 判断时限，事件处理不得为判断状态重复计算分位数。完成的报告缓存聚合结果；最多 15 秒/512 样本，隐藏或弹窗遮挡只记通用跳过原因。绘制提交计时是浏览器/驱动调用的 CPU 时间，不能当作精确 GPU 时间，RAF 间隔也包含既有渲染预算等待。


### CONTEXT-GOALS-V2：跨空间情境、历史问答与生活目标（2026-12-04）

`household-situation`纯核心关联同来源5分钟内的可信身份锚点与新鲜目标房间存在事件；`services/household-situation`复用知识库的带证据版本假设，清除身份产生反证，不向IdentityContext或许可写入。`household-situation-events`只订阅已就绪来源的有意义事件，不因设备快照启动推断，不增加采集。`identity-observation`仅记录本人明确确认或已同意的本地身份观察；摄像头适配只使用既有观看下新鲜、单人、唯一房间且当前同意的稳定识别元数据。无图像、特征或新增观看租约。名称展示复核当前成员状态。

房间通路在原布局`connections`保存，由原房间编辑属性中的共用任务维护，跟随草稿/撤销/保存。通路只是明确确认的局部图；未登记路线保持未知，不根据几何相邻创造门洞，也不将无直接通路当作全屋不可达。知识库模型版本与布局版本绑定，版本更新不重写设备状态。

`POST /api/home3d/history-query`由`routes/home3d-household-history`检查管理员成员、来源和精确空间映射，`services/household-history`使用本地日期/空间解释器查询原SQLite事件与引用，分别返回观察、历史推断与缺口。SQL按来源/空间/时间/类型先过滤再限量；证据按原ID和同来源取回。日期解释明确Asia/Shanghai及缺年份假设，保留期不足不推定无人；事故查询不由在场推定责任。没有模型请求或设备动作。

`POST /api/home3d/goals`把受控中文阅读/休息/离开此空间/改善舒适度目标编成多个能力步骤，未知附加限制要求澄清。`household-goal-planner`只接力与完整现有单动作结构规则、原条件和授权逐项一致的动作，经原AutomationEngine、Runtime、目标锁和回读运行；不跳过持续条件，不自行调用HA。每一步重新读取依据，回读后才继续，暂停/撤权/不确定停止。任务摘要在同SQLite记录，收据短时内存保存，重启不重放。`POST /api/home3d/goals/handoff`提交；`POST /api/home3d/goals/reconcile`核对原运行证明，或由本人明确人工核对后结束目标，保留原不确定设备锁。新计划不是设备许可，设备回读不是生活目标达成证明。

日常入口统一置于原空间动态的“问家里·规划照顾”，错误保留输入，晚响应按空间/账号/情境隔离，未提交计划过期失效，已提交不自动重试。原偏好、照明照顾、自动化管理和共同暂停继续各守原所有权。当前为有限目标和能力组合，不代表任意自然语言规划、持续后台多目标自治或长期效果已获验证。

### SENSOR-SPATIAL-EVIDENCE（2026-12-07）

`HomeState`通过注入的纯`resolveSensorSpatialScope`在既有HA接收链路关联真实实体、空间与当前布局安装点；严格同硬件主状态/持续时长别名共享安装点，不能借用配置或相邻设备。单条实时事件使用有界的新鲜同伴状态补足原生检测距离，不增加轮询。外观样式不提供感应能力。覆盖范围、默认点与实测点分开，位置始终是安装点，不是人物坐标。

`space-occupancy`保持唯一融合权威；局部、默认或未验证覆盖的负向信号不投整屋无人票，不能与其他位置的存在信号制造冲突。只有绑定当前几何的明确整屋覆盖证明才可赋予整屋负向权重。摄像头未发现目标按局部视野处理。冷启动清空可重建的旧HA/摄像头占用缓存，保留设备事实和不可变历史，等待真实新接收事件。

`sensor-spatial-context`纯投影将最多八条新鲜安装依据交给房间API及H0，不受普通设备列表截断影响；当前布局再次复核位置，错误空间、失效来源和过期证据不进入依据。解释包括局部负向被抑制的原因，传感器存在不等同确认是人、人数或身份。无新设备操作许可。

### PRESENCE-DROPOUT-STABILITY（2026-12-07）

`space-occupancy`在同scope新鲜HA存在证据内保存lastPresenceAt，后继未检出进入既有absence-pending而非新增occupied票。过渡以第一次负向接收三十秒及原正向九十秒的较早者截止，重复快照不续期；安装/来源失效、冷启动沿原清理路径撤回。覆盖不足的持续负向仍为unknown。API/H0沿原pending语义消费，零正向置信不触发身份或执行授权。

`CameraActors`仅对可验证仍ready且同source/view/layout的缺帧保留同ID旧网格，并将其标为temporarilyMissing；原frameAt/expiresAt不变、原位置有效期最多五秒。缺帧不回灌后端snapshot，不带姓名或姿态确认，明确无效新行不得回退旧行。来源、定位、房间和连接失效仍同步清理，保留数量受原六十四目标上限约束。

### 统计连接测试移除（2026-12-10）

账号页不再提供统计连接测试入口，测试 HTML/模块从源码、容器和预览清单移除；旧路径统一返回404。保留正常产品统计与其认证配置接口。


### 全产品使用统计

`product-analytics.mjs` 默认按固定目的地运行，使用封闭事件字典、有界队列与加载失败处理；配置接口 GET `/api/product-analytics/config` 保持认证与只读，响应只含有效衡量 ID。显式空目的地可关闭该部署；不提供账号页开关，不读取旧版许可存储。容器与预览保留该模块，不含家庭配置、密钥或测试页面。

指标设计覆盖整个产品：

| 产品问题 | 事件/维度 | 当前口径与限制 |
| --- | --- | --- |
| 用户主要使用什么能力 | app_open(surface)、feature_open(feature) | 浏览器文档打开及实际导航，不是安装数 |
| 接入与配置是否顺畅 | task_start/result(settings_save) | 当前主界面配置写请求；不代表首次安装完成 |
| 空间管理是否可用 | task_start/result(space_setup) | 空间管理写请求结果 |
| 自动化编辑是否稳定 | task_start/result(automation) | 定义写请求结果，不代表规则实际执行成功 |
| 家庭 Agent 请求是否完成 | task_start/result(agent_request) | 主界面 command 请求应答，不记录用户内容，不等于建议质量 |
| 设备操作是否可靠 | device_command(device_type,outcome,duration_ms) | accepted/confirmed/rejected/uncertain，单次终态；不能混算 |
| 3D 编辑与启动是否顺畅 | layout_save、scene_ready、scene_error | 保存应答、初始绘制耗时、有限错误类别；不是全部纹理或 HA 就绪 |
| 摄像头、账号、偏好使用情况 | app_open 的页面类别 | 具体取流成功率、注册漏斗与偏好反馈结果尚未接入 |

统一预留 task 类型 connection/device_binding/camera_open/account_setup；仅有字典不代表已有打点。后续应在相应用户任务完成点接入，不通过全局 fetch 拦截或记录原始 API 来凑覆盖。最优先看任务失败率、结果不确定率、加载耗时 P50/P95、功能采用情况，再按版本迭代比较。GA 访客数不得解释为家庭数，不采集永久安装 ID；当前无真实安装留存、人员识别准确率或 Agent 建议质量指标。

GA 管理端：关闭增强型衡量；为 surface、feature、task、outcome、device_type、reason 创建事件级自定义维度，duration_ms 创建毫秒自定义指标。用探索报告分别做功能采用、任务开始→结果、失败/不确定分布与耗时。结果事件与开始事件无唯一任务 ID，不支持精确跨事件逐次配对，允许后才发生的任务进入样本；同意率、拦截、网络可达性会导致样本偏差。生产不启用 debug_mode，测试页仍单独使用 debug 事件。

部署在本机私有环境或分发渠道配置同一个开发者目的地 ID，源码示例保持为空，避免真实部署标识入库。各部署域名、端口不是 GA 目的地；改地址会改变当前浏览器许可和访客存储，不影响允许后的统一接收。接收方与来源选择需在发布说明中披露。


### 户型布局传输

`home3d/layout-transfer.mjs` 为无IO文件协议校验，复用 HomeLayout.validate，校验格式、UTF8文件体积、危险键、层级及PNG底图尺寸；创建和解析同一格式。`layout-transfer-dialog.mjs` 负责本机文件摘要和明确确认；app提供应用函数，在图片上传前后检查草稿与保存版本。导入走原commit/undo/newSchemeDraft和已有图片上传，不新增写入或覆盖接口；已有方案保存流程负责持久化和版本冲突校验。布局方案与更多菜单调用同一功能。

### DOCKER-ONBOARDING：入口与所有权

`scripts/container-entrypoint.js` 显式准备缺失的空白配置和私有启动令牌，再启动原server；导入不写文件。独立初始化码与访问令牌分别保存在运行目录，配置与数据保持原所有者。`lib/routes/setup-onboarding.js` 仅负责首次账号状态/创建、同源与高熵码校验、并发和限速，账户持久化及登录仍由Accounts拥有。HA沿原settings路由和连接变更栅栏，不新增自由网络代理或执行授权。

`setup-onboarding.mjs` 是首次任务控制器与页面，刷新依据服务端状态恢复；令牌不进入可观察状态或浏览器存储。启动包生成器只读取Git受控且Docker COPY声明的文件，不收集家庭配置、运行目录或任意上传。命名卷负责config/runtime持久化。`scripts/onboarding-smoke.js` 使用临时数据与回环模拟HA验证完整路径；容器CI补充空卷初始化和重启核验。本机无Docker时不得把原生验证表述成已测容器。
