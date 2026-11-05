# 冥沼凭证来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-order-authority-20261105`，基线`6f5d8ca`。本批保护凭证经验、领取历史、进阶权益及周期来源，并修复原配置63至90档空普通奖励阻断进阶领取和到期结算。

1. [x] 六份真实SQLite复现`mingzhao-order-probe/probe-1793885631112/report.json`：暖缓存遮蔽坏领取记录；SQL已领普通0档、已激活进阶时仍能再发对应奖励/礼包；较新周期被旧缓存覆盖；冷错误周期/字符串经验被修复成正常值。初97项基线2通过/95失败，`mingzhao-order-baseline.log`。
2. [x] 新增`mingzhaoOrderStateValidation.ts`并接入完整冥沼来源/保存守卫。显式错误经验、权益、数组、重复/未达成档位及错误/不完整周期拒绝；经验/end_time保护uint32，term_id保护int32，领取档位保护原奖励配置支持的uint16。缺失旧字段仍兼容，未初始化周期迁移须保留经验与领取历史。
3. [x] 同一期经验、普通/进阶领取历史和付费权益不可回退；同起点不能更换term/end，周期起点不可回退、不可在上期结束前重开。合法下一期允许重置，不损坏35日原子邮件、普通/进阶补领及回拨保护。所有原积分/次数入口安装同一完整守卫，登录绑定/顶号、后台保存及充值商品1306共用。
4. [x] 新增97专项，相关357/0，`mingzhao-order-related01.log`。冷热SQL及pending、来源较新历史/权益/经验/周期、不完整周期、六种绑定及修复重试、旧进度迁移、精确普通/进阶补领、保存失败回滚重试通过。原有35天、到期一次邮件、跳过周期、回拨不买、礼包/1280元宝返还及普通充值统计保持。
5. [x] 初全仓`mingzhao-order-full01.log`12769/0；加入空普通档修复及10专项后相关367/0（`mingzhao-order-related05.log`）、最终全仓`mingzhao-order-full03.log`12779/0，无跳过，183252.0028ms。full02为12778/1，原因是临时客户端探查改变了验收副本换行符；已恢复两个分发客户端，先独立idleClient4/0后重跑full03，未放宽原检查。
6. [x] 原生`--mingzhao-order-authority`独立21150/21151，`mingzhao-order-native01.log`及`mingzhao-order-authority/optimization-1793886078453`两份report passed，errors/nativeErrors/failedRequests空。已打开的原生0档领取鼠标遇坏SQL/已领SQL/坏周期/字符串经验均拒绝，字节及库存保持；修复后普通0档300幽冥果。原生进阶弹窗购买遇较新付费SQL拒绝，修复后1280元宝扣还、激活礼包精确一次，0档进阶补领3000果/4袋。真正停服同库冷启动后同角色保留3300果及两条0档历史，原生3档再发900果到4200；重复0/3及再购不能增发。坏角色10006在绑定前拒绝、SQL保持，metadata保留。已实看暖拒绝及冷坏登录截图。
7. [x] 原玩法初轮`mingzhao-order-gameplay01.log`正常6组/重启6组通过；最终含空普通档修复的`mingzhao-order-gameplay02.log`及`mingzhao-gameplay/optimization-1793888059807`两份report passed，errors/nativeEventErrors/failedRequests空。真实三层胜利/条件和回合收益/榜单/0与3档凭证/购次/第四次拒绝/真实失败双录像及重登保持。第二轮创建新隔离角色复验玩法；相同旧角色冷持久由本批专项验证。
8. [x] 空普通档真实SQLite证据`mingzhao-empty-lane-probe/probe-1793886149812/report.json`：原配置63至90档award恰为字符串空值，原先付费63经验领奖和到期均失败。只把原空字符串解释为无该档奖励，null/undefined/空容器/坏描述继续报错，原子回滚保持。新增10项覆盖全部十档、未付费拒绝、普通/付费到期、部分领奖/邮件失败重试及五种坏配置。
9. [x] 最终原生`mingzhao-order-native04.log`及`mingzhao-order-authority/optimization-1793888962928`暖/同库停服冷两份report passed，errors/nativeErrors/failedRequests空。全部63..90档真实鼠标逐档成功，共13200果/4袋、没有虚构普通领取历史；90经验旧期到期只补十档进阶，原生邮件详情/领取成功，13200果/4袋冷持久、无重复邮件和收益。0/3档权益和坏登录同时复验。已实看90档已领、原生邮件领取和冷3档已领截图。
10. [x] 文档资源1137项0失败、差异和工具语法检查通过。
11. [x] 实施`6fb8d96`及主线合并`adc9f0d`均已推送，`git ls-remote`核对两个远端分支；主线运行时代码/测试/工具与实施树相同。本流水提交仅补交付记录。

初截图出现领取按钮暂未更新，补充渲染模型/按钮状态断言并实际滚动定位后，未修改客户端的暖/冷均正确更新；临时客户端补丁已完整撤回，不把假设记成已修问题。最终保留原生渲染/禁用断言。native-visual-baseline首次因为行被滚动遮住失败；native02仍遇激活动画遮挡，等待原生动画后再核hit target；native03已跑完暖业务但写邮件BigInt报告失败，修工具序列化并保留原失败日志，最终native04完整重跑通过。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-order-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持。
