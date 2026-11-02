# 荆州商会：三个元宝商品与原399期活动

基线`efdbe99`，分支`codex/jingzhou-chamber-20261103`。沿用现有商品计划，接入charge.type16的1601、1602、1603；未改变洛阳31601、征收307xx或其他未实现商品。

## 原规则与范围

- 原客户端`SwingGiftCtrl.send19074/on19074`、`LimitDtUi`和购买后`on19075`组成商会入口。点击购买最终调用公共12302商品处理器，19075只由服务器通知成功购买次数。
- `activity_data#2`的activity_id2701、activity.type27有399期，rules均为`{SKU,原价展示,实际人民币价格,限购,奖励ID}`；奖励ID精确关联`activity_data#3.award`。charge.type16与activity.type27不是同一编号体系。旧映射误指activity_tax_data已修正，并从生成器重新生成映射文档。
- 原配置无附加condition，各期互不重叠；每期三个SKU均各限购一次，价格1/6/30对应10/60/300元宝。先具备完整付款余额，再发包括20/100/300返元宝在内的全部原奖励。
- 全部399期为原绝对时间戳：2019年至2021年，最后一期结束于2021-05-05 23:59:59（UTC+8）。本批不设计新循环或把旧活动重开到2026年；当前日期查询返回关闭，购买拒绝。这是已实现的历史活动闭环，不代表现在有新一期商会。

## 实现

- 新`jingzhouChamber`保存按唯一期次隔离的起止时间和精确SKU次数；查询只读，不创建默认档、不刷新期限，也不提交无关pending。
- 19002活动总表与19074商会面板使用同一原期次；结束时间包含最后一秒，end+1关闭；时钟早于已有后期购买记录时拒绝回开。
- 共享充值入口先校验期次、SKU、价格、限购及完整原奖励，再在原玩家事务扣元宝、发货并保存次数。商品不增加现金金额、每日充值、VIP、充值天数或额外月卡进度。
- SQL与pending分别校验；读取失败、数组、坏期次和坏次数不修复覆盖。两层合法购买证据按较大次数保留，防旧缓存遮蔽持久已购；原metadata继续保留。
- Repo注册独立纯写入验证器；奖励资源或背包数量溢出、拒绝及部分SQL失败完整回滚，无提前成功包或弹窗。
- 复用此前元宝支付改造后的原生按钮，不新增客户端补丁。原商品名称里的人民币档位保留，实际付款按钮显示10/60/300元宝；19075实时改为“已购买”并禁用。

## 验证与证据

- 29项初始专项：旧版7通过/22失败；最终扩至32项，含坏SQL/pending、坏经济依赖、拒重、完整现金隔离、历史已购、跨期、部分保存失败与资源/道具溢出。
- 新专项与现有商品可用性共174/0，日志`server/data/runtime-verification/jingzhou-related01.log`。商品目录已改普通充值12、元宝商品路由143、待接入137，共292；路由计数不替代各SKU实际验收。
- `node tools/auditJingzhouChamber.cjs`：真正磁盘SQLite逐399期/1197个SKU与奖励组合走12302购买，每次随后拒重，最终钱包/背包与独立原始descriptor账本完全相等；实际关闭重开SQLite保留所有期次和账本。报告`server/data/runtime-verification/jingzhou-chamber/audit-1793639070567/report.json`；日志`jingzhou-catalog02.log`。
- 原客户端正常3组、真正停服同库重启2组通过，最终目录`server/data/runtime-verification/jingzhou-chamber/optimization-1793639457602`，日志`jingzhou-native02.log`。首期与末期各三个SKU共六次真实鼠标点击；核对完整17021、精确元宝差额、现金隔离、19075按钮刷新、拒重与end+1关闭。冷恢复不是仅new Player或刷新网页，套件确实停止再启动同一隔离服务器及数据库。
- 页面错误和失败资源均0，两阶段均恢复隔离游戏时钟。历史期次通过隔离GM设时再由真实10010心跳同步到原客户端；不是自然游玩到历史日期，未改操作系统时钟或正式实例。
- 已实际查看首期1009010和末期1087030截图：三档原奖励、10/60/300元宝及剩余时间正确；原名称保留1/6/30元档，第一档限购文字部分被原聊天浮钮挡住，不声称无遮挡全页面视觉验收。
- 完整4316/0，466982.5291ms，日志`server/data/runtime-verification/jingzhou-full01.log`；最终相关448/0，119019.346ms，日志`jingzhou-related-final.log`，覆盖公共付款、福利/坏依赖/充值、原洛阳和活动查询。
- 原元宝商品原客户端回归正常4组/真正同库重启2组通过，目录`server/data/runtime-verification/gold-products/optimization-1793639457379`，日志`jingzhou-gold-regression.log`；普通充值、原奖励、独立凭证及未累计充值保持，页面及资源错误0。

复现均在server目录执行，后台共享CPU affinity3两逻辑核心、Idle优先级：

```powershell
node --test --test-concurrency=1 tests/jingzhouChamber.test.ts tests/chargeProductAvailability.test.ts
node tools/auditJingzhouChamber.cjs
node tools/runOptimizationAcceptance.cjs --jingzhou-chamber
node --test --test-concurrency=1 tests/*.test.ts
node tools/auditProductPaymentCatalog.cjs
```

## 后续

继续限时商市type12等有完整原规则的商品。剩余137=1301/1302/1305三个凭证与134个其他商品；1301/1305原等级奖励表仍缺，不能用总预览倒推逐级奖励。持续目标保持active，正式9000/9001、玩家数据及已有备份不动，长期稳定性仍暂缓。

## 合并记录

业务`59192c56b5d559a339ab528dc5515e6ac4c2b895`，合并`82b5e485457660dd5821932883b432cc2a07d377`；提交与合并前均fetch核实远端主线未出现其他增量。合并树与验收工作分支完全一致，合并后相关448/0，28643.6447ms，日志`server/data/runtime-verification/jingzhou-merged.log`。工作分支及main按既有流程发布，原客户端未新增补丁。
