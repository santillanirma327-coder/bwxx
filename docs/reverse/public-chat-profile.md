# 公共聊天真实资料快照

2026-10-28，负责人Codex，分支codex/public-chat-profile-audit-20261028，起点27a74fe。

公共10400的buildChat固定looks空、guild_name空、city空，且直接取未夹限的row.vip_lev；与12011真实角色和10402私聊口径不一致，原生聊天头像/气泡无数据。

范围：公共消息一次性只读投影发送者真实资料；live10400、内存10413以及持久分享历史沿用同份快照。原本系统101保持系统身份，不虚构玩家头像。预计修改chat.ts、专项及隔离原生工具；不扩展公共文本持久化，不改变频道/冷却/分享可见性。

验收：当前未落盘外观、军团、城市与统一VIP只读投影、默认空存档不污染真实状态、后续换装不改旧历史；原生真实发送/头像/点击资料/冷历史以及分享历史资料一致。隔离19460/19461和runtime-verification/public-chat-profile/专用数据库/覆盖目录。

## 完成验证

buildChat统一接收真实配置平台，对previewPlayer读取当前buildLooks及role.city，军团名来自发送者真实row，VIP走统一vipLevel（0～13夹限，与looks中key5一致）。10400和写入历史共用同份资料值，之后换装不会改旧消息快照；系统101保留空系统外观，不伪造角色。

- 起点6项1通过/5失败，修后6/0；覆盖实时/内存历史、默认空状态、实时未保存换装、VIP旧越界、后续换装不污染、持久分享新世界，以及系统身份。
- 相关`node --test tests/publicChatProfile.test.ts tests/privateChat.test.ts tests/heroShare.test.ts tests/equipmentShare.test.ts tests/chatHistoryClient.test.ts`66/0。完整`node --test tests/*.test.ts`2225/0/0跳过，66.22秒，日志`server/data/runtime-verification/public-chat-profile-full01.log`。
- 隔离19460/19461、public-chat-profile/game01.db及client01，`node tools/publicChatProfileBrowserAcceptance.cjs`最终五项通过，报告`server/data/runtime-verification/public-chat-profile/public-profile-browser-1793125730148/report.json`。真实按钮发送完整资料、鼠标点击当前精确角色头像/12064、真实12232换头像后新旧两图同屏、10413完整快照相同、10411自动发布带同口径资料。
- 核对原PID9436/启动时刻/双端口/库后停止并实际重启，再运行`node tools/publicChatProfileBrowserAcceptance.cjs --cold`一项通过，报告`public-profile-browser-1793126668735/report.json`。普通文本消失，持久分享保留发布时头像/V3/军团/城市。新旧同屏与冷分享截图实看；最终页面/派发/资源错误0。
- 工具前置失败：不完整role夹具导致exp缺失，已用原getRoleSave构造完整字段；100002需要真实拥有曹操，已补实际英雄而不跳解锁；复跑不能点第一个历史角色头像，已按完整发送者ID精确匹配；第二次发送必须等待原按钮10秒冷却；冷登录须等实际10413模型到达。上述失败报告均保留，不冒充最终。

本批无客户端业务补丁，不新增协议，仍584处理器/0重复。原始账号/数据库/报告只在本机忽略目录。合并后相关复验与最终服务退役见项目流水。
