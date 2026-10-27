# 切磋录像分享真实性与冷历史

2026-10-28，负责人Codex，分支`codex/duel-share-audit-20261028`，起点`8be84e5`，业务`ba4bb9a`，合入`7b973fb`。业务、自动回归和原生验证完成。

原生胜负窗的世界/军团按钮将`{qiecuo_share,record_id,source_name,target_name}`发给10400；点击原文本链接经确认请求14009。切磋本体已发布，但该token尚作为任意普通文本广播，可伪造记录或双方姓名，且分享消息重启即失。此批只补该闭环。

范围：真实type2实时战报、实际发起者所有权和发布时双方姓名、原按钮频道1/4/8、单次原子发布/持久冷却、同区与军团可见性、发布时头像资料快照及冷10413、私聊/混合token拒绝。记录本体仍按原14009同区查询，不擅改其他战报回放权限。

缺失原服分享寿命/冷却采用独立`local-gameplay/duel-share.json`显式本地策略：历史保留7天、分享间隔1秒，与现有武将/装备分享一致；历史过期不删除真实战报。普通文字和私聊不新增持久化。

预计文件：db/db.ts、db/repo.ts、modules/chat.ts、新duelShare.ts/策略/专项测试、playerDuelBrowserAcceptance.cjs增量验收及本记录。验收覆盖伪造/跨区/冒领/频道/退团、失败事务、拒重、过期无写查询、真实重启10413及原分享链接自然回放，独立19480/19481和runtime-verification/duel-share/专用库/覆盖目录。

## 完成的实现

- 新duel_share表仅保存已验证的发布消息。事务校验battle_record实际rid、type2/record_type0、双方真实快照姓名后才INSERT，保存成功后才广播/入内存历史。一个战报在同平台/区/发起者/频道/军团范围只发一次；持久冷却跨world/连接仍生效。
- 公共历史合并已发布切磋消息，保持原头像/城市/VIP/军团快照；冷查询按平台/区/当前军团筛选，内存副本同样过期，缺失战报不显示死链接。查询不清理表或篡改记录；7天后战报仍可原14009读取。
- 私聊不发布该公共token；任意混合/附加文本、伪造姓名、他人记录、非切磋战报、越界ID及非原按钮频道均拒绝。特殊名称包含hero_share/qiecuo_share也只进入一种发布流程，不产生已持久却回复失败的半成功。

## 自动验证

在server目录运行：

```powershell
node --test tests/duelShare.test.ts
node --test tests/duelShare.test.ts tests/heroShare.test.ts tests/equipmentShare.test.ts tests/privateChat.test.ts tests/publicChatProfile.test.ts tests/playerDuel.test.ts
node --test tests/*.test.ts
```

起点11项中1通过/10失败（不能把既有同区隔离当新成果）；最终专项14/0，相关81/0。覆盖真实单次发布、频道和军团范围、伪造/冒领、失败INSERT事务回滚、私聊拒绝、改名快照、特殊名称、过期只读、120条最新有序去重、SQLite实际关闭重开/新world/持久冷却。完整2256通过/0失败/0跳过，67.76秒，`server/data/runtime-verification/duel-share-full03.log`。无新请求协议，仍585处理器/0重复。

## 原生复现与证据

使用19480/19481、DB_FILE=data/runtime-verification/duel-share/game01.db、GAME_OVERRIDE_ROOT=data/runtime-verification/duel-share/client01、ACCEPTANCE_OUTPUT=data/runtime-verification/duel-share、BROWSER_ORIGIN=http://127.0.0.1:19480，其他变量按开发文档。

```powershell
node tools/prepareAcceptanceClient.mjs --offline
node src/main.ts
# 另一窗口相同隔离变量
node tools/prepareAcceptanceClient.mjs
node tools/playerDuelBrowserAcceptance.cjs --share
# 实际退出专用服务，同库重启后
node tools/playerDuelBrowserAcceptance.cjs --share --cold
```

- 正常六项最终`server/data/runtime-verification/duel-share/duel-browser-1793130803904/report.json`通过：真实详情切磋/自然胜负/原统计按钮重跑；伪战报、伪姓名、错误频道收到原12199且无广播；真实世界分享/链接鼠标/确认/自然录像通过；第二原客户端冒领拒绝。
- 首轮冷恢复两项`duel-browser-1793130604643/report.json`通过，最终业务版本实际再重启后`duel-browser-1793131002449/report.json`同样两项通过：10413原头像与可点双方姓名恰一条，点击原链接14009并等待自然结束，统计双方姓名/真实伤害一致，截图实际查看。
- 原生首次PID8628、重启13764、最终正常796和最终冷PID23664均核启动/双端口/专库后退出，19480/19481空闲；无GM时钟改动。页面/派发/资源最终错误0。
