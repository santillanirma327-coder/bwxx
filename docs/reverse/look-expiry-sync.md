# 当前限时外观到期与历史发布快照

2026-10-28，负责人Codex，分支`codex/look-expiry-sync-20261028`，起点`44b9475`。

业务`3e24a55`，合入`c087a6a`；合并后外观/资料/好友/聊天/分享/兽灵/旧战斗兼容326项通过、0失败，见merged.log。

称号/框/气泡面板虽已过滤到期记录，但`role.buildLooks`仍直接使用保存的cur，玩家详情、好友、排行榜及新聊天会继续引用过期外观；在线也没有自动移除/持久同步。此批同时保护即时只读投影和真实在线清理，保留历史消息发布时的资料。

## 实现

- `services/lookExpiry.ts`只读判断当前三个槽位的明确到期记录；永久拥有优先于残留计时器。称号用真实title.owned，框/气泡用look.owned/expire；恰好到期即失效。已有旧档缺少拥有/时间元数据时不擅自抹掉未知来源。
- 共用`buildLooks`调用有效外观投影，称号回0、框回10000000、气泡回20000001。读资料/好友/排行/新聊天不保存当前槽位、不创建默认look/title模块。发布时生成的普通文本及持久分享快照保持原外观，不随当前到期被改写。
- Look模块进场及世界原10秒心跳对真正拥有会话清理：三个当前槽位同事务保存后才通知本人和好友，所有权、期限及旧分享不删除、不续期。写后失败恢复SQL/模块/原待保存集合，不发清理通知，下次心跳重试；查询期间即使保存失败仍只显示有效外观。
- 旧会话/闭合会话不能代替新连接保存。好友资料通知先于本人socket写入，发送异常不回滚已提交结果，也不阻断健康好友。本人刷新仅受影响的原清单、12201及12011，回复基于隔离投影，不调用称号/框的新授予流程。
- 三类清单、穿戴校验与称号属性统一使用已有Player.now，在线/离线均绑定所属world时钟；没有设置GM偏移。兼容现有只读peek型旧战斗调用，缺时钟时按工程既有做法回退epoch，不初始化真实模块。

## 回归

新增13项，已修正原分享夹具遗漏platform/显式发布请求后，在44b9475原源码复核为1通过/12失败，见baseline-corrected.log；永久与旧档兼容原来即通过。新实现13项通过，覆盖秒边界/永久优先/无默认、三个槽位同步且每个通知前冷读均已保存、部分SQL失败回滚重试、空操作不提交待保存、闭合/顶号、本人发送异常、原世界心跳、冷进场、在线/离线详情只读、旧文本/持久分享冷读及称号属性同钟。

```powershell
node --test tests/lookExpiry.test.ts
node --test tests/lookExpiry.test.ts tests/frameInfo.test.ts tests/lookWear.test.ts tests/titleWear.test.ts tests/bubbleWear.test.ts tests/publicChatProfile.test.ts tests/playerInspection.test.ts tests/animalSoulEconomy.test.ts
node --test tests/*.test.ts
```

相关95项通过；首轮完整1961通过/520失败，源于将Player.now当成所有历史战斗适配器必备接口，随后发现旧攻城适配器只有peek。已按既有animalSoul只读适配方式修复，无修改旧战斗断言；攻城/爬塔/将星录及本批共41项通过。最终完整结果另见本任务full02.log。

最终完整2481项通过、0失败、0跳过，96.99秒；最终13项专项另核通知发生时SQL已提交。

## 原生复现与环境

独立HTTP29680/WS29681，`GAME_OVERRIDE_ROOT=data/runtime-verification/look-expiry-sync/client01`，BROWSER_ORIGIN为http://127.0.0.1:29680，DB_FILE/LOG_DIR/ACCEPTANCE_OUTPUT都在本任务目录，GAME_WEB_ROOT=../client、WORLD_LEVEL=108。客户端先prepareAcceptanceClient离线生成，启动后在线核实际路由，浏览器核WS29681。

`node tools/lookExpiryBrowserAcceptance.cjs`使用真实双客户端、原好友关系、仅发布者三个当前限时槽位的120秒夹具。原发送按钮发到期前文本、原10411控制器发布持久分享，自然等待真实epoch到期，不改GM时间。先核无好友11801请求的自动推送、三个槽位已保存和观察者完整模块SQL/关系图不变，再验证实际新消息默认气泡与旧黄色气泡并存，最后原12064查询当前默认值。资料12064会触发原端关系查询，因此安排在零查询自动刷新断言之后，不通过人工关闭原客户端行为伪造通过。

game01首轮将role_id当普通数字编码成0，已纠正为原int64；不将此工具失败称为业务复现。保留到期旧库后以`--resume --expired-baseline`重查：报告`look-expiry-sync-browser-1793154326841`真实返回过期的10000103/3000004/20000002，明确与默认值相反；该库是在真实120秒后复查，没有跳时钟。

修后game02已真实清理并同步三个槽位，但观察者在线礼包的正常计时更新造成全模块SQL比较失败。最终game03将中性观察号预置为已领完原在线礼梯度，保留全部模块SQL断言；不忽略olGift模块，不将合法在线计时当作本批缺陷。

实际停止服务后同库重启，`node tools/lookExpiryBrowserAcceptance.cjs --cold`核已保存默认外观、旧持久分享的原外观/贴图及新消息默认贴图，普通文本仍遵循原只保留内存的契约。原始账号/数据库/日志/截图只留本机runtime-verification/look-expiry-sync，不提交凭据。

最终game03正常报告`look-expiry-sync-browser-1793154707200`四项通过，实际同库重启冷`look-expiry-sync-browser-1793154886251`两项通过。截图正常02好友默认框、03旧框/荆州城主/黄色气泡与新默认消息并列，以及冷07旧持久分享与新默认消息均已实看，页面/派发/资源错误0。FriendUI不画称号/气泡，此处三槽位自动刷新的依据是原11801/12201和SQL；完整三外观的视觉对照来自真实聊天行，没有把好友头像图冒充称号/气泡渲染。

自有修前3016、修后game02的13620、最终game03的9368及实际冷19224均核命令、创建时刻、双端口及专库日志后退役。正式9000/9001、正式库/账号及GM时钟未动。
