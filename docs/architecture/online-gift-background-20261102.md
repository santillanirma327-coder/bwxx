# 在线礼包后台保存与断线锚点保护（2026-11-02）

负责人Codex；基线87d9852；分支codex/online-gift-background-20261102；业务bb3de45。

## 问题与修复

上一批隔离审查确认：30110查询能保护坏SQL，但暖缓存中的在线进度经后台计时或断线结算变脏后，flush仍会覆盖坏SQL。补充测试还复现了saveAll、无关玩家事务、批量保存和直接Repo写入的同类路径。坏pending为null时，旧计时函数会抛异常；退出保存保留玩家对象后，未清理的连接锚点可能在修复重登时累计离线时间。

Repo增加可注册的同步模块写入校验。在线礼包在查询/登录/领奖校验时注册规则，回调仅保留真实配置档位ID，不持有玩家或会话；以后该Repo保存olGift时，直接解析当前SQL并分别检查SQL与待写入值。由原有事务完成回滚，合法pending和metadata保持，保存失败仍留待重试。其他系统可以复用这个注册入口，本批实际注册对象为olGift。

计时结算验证当前pending和时钟，坏pending不使世界循环中断；断线始终通过finally移除连接锚点。正常暖缓存遇到坏SQL时继续保留真实在线进度，写入由守卫拒绝；退出后重试仅保存断线前进度，重登以新锚点继续。旧版缺loginTime/lastTick的合法记录在迁移时以本次观察时刻补齐，保留已累计秒数与原领取证据。

## 验证

server目录：

```powershell
node --test --test-concurrency=1 tests/onlineGiftBackground.test.ts tests/onlineGiftBoundaries.test.ts tests/onlineGiftEconomy.test.ts tests/coreSafety.test.ts tests/logoutPresence.test.ts tests/playerMutationNotifications.test.ts tests/giftSelectionState.test.ts tests/guildMembershipAtomic.test.ts
node tools/auditOnlineGiftBackground.cjs
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --online-gift-background
```

- 首轮新增27项在原版26失败/1通过，日志online-background-baseline.log；随后补齐8项，最终专项35项，相关132/0，online-background-related.log，6077.0288ms。
- 覆盖五类写入路径的坏JSON/null/数组、SQL坏字段与坏pending分别保护、实际世界tick、退出/离线重试、顶号/角色切换拒绝及修复重试、部分SQL失败回滚、冷Player共享Repo守卫、旧字段迁移、非法时钟和第二位玩家计时不被阻断。
- 原六份文件SQLite审查在bb3de45上复验，6/6查询仍保留坏SQL，覆盖从6/6降为0/6，六组均保存失败且进度留待重试；online-background-audit-fixed.log及online-background-audit/1793604013257/report.json。stderr为预期拒绝保存日志，不称为无错误输出。
- 全量3831/0、0跳过，499668.9943ms，online-background-full.log；stderr空。被测运行时与测试源码相对bb3de45差异为空。
- 原生online-background-native.log返回NATIVE_OK，正常5项/真正停服同库重启1项通过；online-gift-background/optimization-1793604012518。正常轮记录查询32秒、后续连接27秒、退出冻结60秒（按整数时钟允许上下2秒）；实际离线12秒和等后台重试期间不累计，重登首包精确60秒。页面/分发/资源请求错误列表均为空，stderr空。
- 已实看real-online-first-reward.png与actual-restart-first-claimed.png：50元宝名称/数量、顶部50余额、首格已领与下一档倒计时可见；奖励资源图标和主城场景未完整渲染，冷图还有重复领取提示残影。本批完成协议、存档与真实按钮功能验收，不宣称这些资源或完整场景的视觉修复。

原生使用独立20210/20211与online-gift-background目录。从0秒起真实等待世界心跳保存，注入本批隔离角色的坏SQL，等待26秒覆盖实际后台保存窗口，并用实际11102请求验证无关事务被拒绝；真实关闭浏览器连接后离线等待12秒，恢复原SQL并等世界自动重试。工具用断线前查询秒数与实际连接时长建立上下2秒误差边界，随后新连接首包必须精确等于持久冻结秒数；第一档实际鼠标领奖、精确原奖励与重复拒绝也需通过。再由套件真正停服同库重启验证。原始数据库、日志和截图保留在本机忽略目录。

测试/验收共享两逻辑核心预算，Node为Idle；全量单工作进程亲和性1，验收及子进程亲和性3。正式实例与原有备份未改。

## 后续

按持续计划重新fetch协作者增量，继续主线明确缺口和已有活动/跨服候选审查。后续模块是否注册存档写入规则，需要各自独立规则和验证，不将本批olGift保护外推为全项目坏档保护完成。

## 合并复验

工具/文档3078e8c、主线合并95b6eda。合并后运行时、测试和验收工具相对3078e8c差异为空；相关132/0、0跳过、10306.64ms，online-background-merged.log，stderr空。最终文档发布提交在合并之后，推送后ls-remote核对远端main。
