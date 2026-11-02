# 限时商市与奇珍宝阁：接入前审查

基线`b179bccb5ff8f8098c77984f2cdb6762bbcbcc17`，分支`codex/limited-markets-20261103`。本次只新增独立审查工具及计划记录，未改变运行时或开放商品。

## 原配置与真实入口

| 商品族 | charge.type/SKU数 | activity.type/期数 | 查询/购买次数推送 | 原奖励组合 |
|---|---|---|---|---:|
| 限时商市 | 12/14 | 8/87 | 19031/19032 | 678 |
| 奇珍宝阁 | 21/13 | 39/52 | 19301/19302 | 297 |

合计27SKU、139期、975个精确奖励组合，均能关联真实`charge_data.product`和`activity_data#3.award`；975组所有原奖励descriptor均为有效gain/item及真实item_data项。各族原期次内部无重叠，均为2019～2021年绝对时间，不存在原表规定的2026年重开或周期循环。

`SwingGiftModel.scmd19031Handler/scmd19301Handler`先用`entrance/activity_id`取得活动模型，并检查`unique_id`配置的condition.lev；原列表`good_list`字段为charge_id、buy_times、left_times和完整items。19032/19302只更新相应SKU的剩余次数。

原限时商市页面`MidAutumnActivityPage5`与`MidAutumnActivityPageItem5`使用19031列表，原按钮调用公共`RechargeCtrl.rechargeMoney(charge_id)`。因此后续需同时接19002活动目录、查询、真实12302支付及购买次数推送，不能只给商品发一个元宝奖励。

## 易混淆字段

- 三字段规则为`{SKU,限购,奖励ID}`；四字段在奖励ID前另有1/125/140。活动condition.lev与部分商品的125值一致，而其他期包含低档1与高档125/140并列。
- 原客户端只接收已经筛选的列表，不消费上述额外字段；不能声称已由客户端直接证明原服服务端如何解释该字段。下一批采用“商品最低等级”的保守兼容解释并单列依据边界，低等级不获得高档奖励，不把125当购买次数或奖励ID。
- activity.type8曾包含1208～1212，当前这些SKU的charge.type为21。必须按真实活动期次、精确SKU和奖励ID匹配；仅按charge.type选择活动族会串奖励或漏掉历史商品。
- 限购存在1/3/6/9/18等原值，不能套用荆州商会的一次限购，也不能自动重置为日限购。
- 原配置entrance包含空字符串和1/2；后续须验证原模型入口兼容，不能只在工具里伪造活动缓存让按钮通过。

## 真正SQLite与当前行为

`server/tools/auditLimitedMarkets.cjs`逐27SKU建立独立磁盘SQLite，使用真实`createModules`注册表和12302处理器；角色140级、100万元宝、对应原历史期次，留合法无关pending。对照包括role_module完整SQL、角色行、cache和dirty。

- 27次购买均返回未开放，SQL、余额、背包、充值和pending均保持；没有成功包或奖励。这是正确的默认拒绝保护，**不计作商品已实现**。
- 19031和19301均未注册，两个原生列表入口缺失。
- 139期/975奖励关联与期次互斥检查通过。该静态核对不冒充975次实际购买、原生点击或冷恢复验收。
- 报告`server/data/runtime-verification/limited-markets/audit-1793640170657/report.json`，27份真实数据库同目录；日志`server/data/runtime-verification/limited-markets-audit-before.log`。

在server目录复现：

```powershell
node tools/auditLimitedMarkets.cjs
```

## 接续实施

按两个真实协议族实现139期与精确SKU/等级/限购/奖励；保留原开闭期，当前日期仍关闭。先增加真实处理器回归，覆盖低等级与125/140边界、三/四字段、两族同时开放及同SKU历史归属，再补支付/次数同事务、SQL/pending/经济依赖保护、拒重及失败回滚。完成975组合实际购买、所有27SKU原客户端与真正同库重启后再调整目录计数。

当前路由仍143、待接137。本次未改服务端/客户端，完整4316/0、相关与合并448/0及原生验证沿用上一已验批次b179bcc；不将审查伪装成新运行时全量验收。正式9000/9001、玩家数据和已有备份不动，后台仍共用两核Idle，长期稳定性继续暂缓。
