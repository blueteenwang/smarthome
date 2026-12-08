# 设备控制实现与能力依据

- device-model.js：无 DOM、无网络的能力描述、命令参数与回读比较，可由 Node 测试直接加载。
- device-controls.js：抽屉、输入、在途去重、停止优先、反馈、状态轮询与关闭清理。
- device-controls.css：仅限定设备控件，沿用主题变量与共用 HomeUI 抽屉。
- lib/routes/household.js：新增管理员权限边界内的单实体状态读取，不放宽账号授权；动作继续使用既有 HA 服务接口。

能力枚举参考 Home Assistant 官方源码：[cover](https://github.com/home-assistant/core/blob/dev/homeassistant/components/cover/const.py)、[light](https://github.com/home-assistant/core/blob/dev/homeassistant/components/light/const.py)、[climate](https://github.com/home-assistant/core/blob/dev/homeassistant/components/climate/const.py)、[fan](https://github.com/home-assistant/core/blob/dev/homeassistant/components/fan/const.py)、[media_player](https://github.com/home-assistant/core/blob/dev/homeassistant/components/media_player/const.py)。实际控件以当前实体报告的数据为准。老集成未报告必要能力时保守不显示，不能把支持一个 HA 平台等同于支持其所有扩展属性。

回读确认是有限的状态比较，不是物理独立传感器证明；服务受理、设备报告完成与真实物理效果必须区分。无法确认时保留“尚未确认”，不从没有报错推断成功。原始实体标识只在本机授权界面的折叠诊断中显示，不能随截图、日志或数据库发布。

### 电视媒体（2026-11-21）

现有媒体设备抽屉增加HA播放状态/标题/进度与按需展开的媒体库。默认Jellyfin来源复用HA，不提供第二份账号配置。浏览和预览是只读；“在电视播放”是用户显式单次操作，须设备声明PLAY_MEDIA，沿用管理员校验。HA受理后回读，尚未回报不宣称已播放；相同票据不能重复发送，结果不确定先刷新状态。

3D屏幕动画跟随确认状态，默认本地静音风景；可选预览与真实电视播放独立。暂停、关闭、失效、面板关闭、页面隐藏及HA来源变化均有停止/清理，不留下后台视频。浏览器播放安全HA媒体路径或经认证与条目/协议/地址验证的独立Jellyfin静态流；不支持的内容明确说明，不开放任意地址代理。

3D中的选片入口显示“在3D屏幕播放”，将内容交给空间工作区的独立播放器，关闭抽屉继续播放。工作区提供播放/暂停、选片、停止；实体电视播放仍使用原“在电视播放”按钮。二者不互相隐式触发。默认静音；离开或隐藏停止，重新进入需显式选片。


3D Home首次设备面板提供已报告能力内的常用操作（电视电源/播放/音量、空调目标温度/模式、风扇与窗帘等），复杂设置进入“更多设置与设备信息”。`DeviceModel.panelControls/panelActionAllowed`与`DeviceControls.panelAction`复用原act/回读，仅显式当前面板允许；隐藏、离页、进入编辑和异步等待后均重新校验。原摄像头/照片quick白名单不扩展，不接收任意服务或目标。电视开机按合法powered集合确认，关机仅off/standby；空调开机按合法开启模式确认，idle/unknown不能冒充。
