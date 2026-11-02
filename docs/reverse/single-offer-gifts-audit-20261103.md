# 限时好礼与神器特惠：下一批接入前审查

在限时商市实施工作树中接续既有计划，独立审查charge.type14/15的17个商品。首次证据时HEAD为`9ae4853`，运行时已含尚未提交的商市修改；此哈希不是证据工作树的完整版本标识。后续发布审查时以记录的实施提交为运行时基线，不将本次审查当作新商品已开放。

## 来源与边界

| 商品族 | SKU数 | activity.type / 期数 | 原查询 / 次数推送 | 原价格匹配 |
|---|---:|---|---|---|
| 限时好礼，charge.type14 | 16 | 10 / 435 | 19035 / 19038 | 435期全部匹配 |
| 神器特惠，charge.type15 | 1 | 26 / 76 | 19076 / 19077 | 33期匹配，43期不同 |

511期均是原绝对历史日期，规则均为`{SKU,原价展示,实际人民币价,限购,奖励ID}`，完整奖励精确来自activity_data#3，均可关联真实gain/item；未发现同SKU同时间重叠。静态关联不是511次实际购买。

限时好礼全部16SKU有完整奖励，限购1/2/3，全活动最低等级含140/175；原entrance有空/1/2/3。原`MidAutumnActivityPage2`还消费rules2中英雄/皮肤/战报展示元数据。共有21期非空rules2，其中20期带正战报ID；本仓库`video_data`是战报列表筛选配置，不是这些战报实体。当前14009只读取真实持久战报，不能凭一个配置ID伪造可播放记录；此展示依赖需要另行记录和兼容。各SKU均有rules2为空且完整奖励可验的期次。

神器特惠1501当前charge_data.price=128，但43个历史期次rules实际价格是328。原19076页面显示rules.price，已有公共支付入口按charge_data.price扣费，因此不能直接开放后少扣2000元宝，也不能全局重写旧价格。下一批先实现价格全部吻合的限时好礼；神器特惠保留关闭，单列历史价格选择问题。原scmd19076Handler另有80级整场门槛，后续服务端也必须保持，不因配置condition为空就漏掉。

## 真实处理器证据

商市发布后已在主线`76a8891fe4b55a4a9d85a9fd1c813fe787549a63`重新运行：17份独立磁盘SQLite全部通过同样的拒绝/无副作用检查，两类查询仍未注册。最终基线报告`server/data/runtime-verification/single-offer-gifts/audit-1793642842073/report.json`，日志`single-offer-gifts-published-baseline.log`；下文首次报告保留为过程证据。

`server/tools/auditSingleOfferGifts.cjs`为17SKU分别建立磁盘SQLite，200级角色、足额元宝和合法无关pending，运行真实createModules与12302。

- 17次购买均安全拒绝，完整SQL、角色行、cache和dirty保持，无成功包或奖励；这是未接入保护，不能计作商品完成。
- 19035及19076均未注册，原页面缺查询入口；19038/19077必须与真实发货事务一并补齐。
- 原511期全部商品/奖励关联通过，43项价格差异明确记录；历史日期不自动重开到2026年。
- 首次报告`server/data/runtime-verification/single-offer-gifts/audit-1793641780898/report.json`，同目录17份数据库；日志`server/data/runtime-verification/single-offer-gifts-before.log`。

在server目录复现：

```powershell
node tools/auditSingleOfferGifts.cjs
```

下一批为type14的16SKU：先真实处理器失败基线，再实现19035/19038、19002、精确期次/等级/价格/限购与12302元宝发货事务；验证435期实购、原生16SKU和真正同库重启、坏SQL/pending与后台次数防退回。原生展示按可核实元数据处理，不伪造战报或额外玩法规则。商市最终全量/发布完成后才开始下一批运行时修改。持续目标保持active，正式9000/9001、玩家数据和备份不动，共享两核Idle预算，长期稳定性暂缓。
