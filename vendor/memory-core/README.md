# memory-core 内嵌分发快照

源工程：https://github.com/blueteenwang/memory-core

这里分发独立工程的 MemoryStore 与 Preferences 原型源码，以保证默认离线部署无需访问私有仓库、安装第二服务或配置令牌。它是来源明确的依赖快照，不在 smarthome 中另行实现通用内核。变更先在独立工程实现、测试，再同步这两个文件。

快照基线：memory-core 0.1.0 开发版，包含尚未发布的 Preferences 模块。本快照适用随附的 Community License 1.0；仍是开发快照，不声称正式内核版本。当前仓库不发布到包注册表。

2026-11-08 开发快照更新：同步独立工程的显式 `Preferences.set`，含情境版本比较、家庭/成员范围 requestId 幂等及 SQLite 原子回滚；候选审批与底层多写操作共用事务。仅同步来源核心，不在应用 lib 中复制实现。API 详情与核心测试在独立工程 `docs/PREFERENCES.md`、`test/preferences.test.js`、`test/delegation.test.js`；正式内核版本仍待固定，许可证见 LICENSE。

同日 P3 候选快照更新：新增 `Preferences.proposeOnce` 幂等候选创建（受信任运行证据由调用方验证），所有新候选绑定 baseMemoryId，审批事务比较当前个人版本。旧无 base 候选读取标识 legacy/versionProtected:false，拒绝直接审批并要求核对当前值；不静默迁移资料。HTTP 新协议与测试仍在独立源工程维护。

同日 P3 撤回快照更新：同步独立 `Preferences.withdraw`，仅撤回指定本人当前已批准版本，保留历史与事件且不恢复旧版本；陈旧 superseded ID 返回冲突，forgotten ID 重试不误删后来新值。HTTP、故障注入与重启测试由来源工程维护。

个人家庭非商业自用免费；企业内部使用、销售、商业集成和收费托管须事先取得付费商业授权。详见随附 LICENSE，与主项目商业授权说明。
