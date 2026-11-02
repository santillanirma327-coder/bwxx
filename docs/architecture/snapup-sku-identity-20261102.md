# 礼包抢购商品身份与周限购验收（2026-11-02）

基线 `96ada3b`；负责人 Codex；接续分支 `codex/snapup-sku-identity-20261102`。原发货代码按价格取第一条奖励，328 元的多个商品会串货；同一 SKU 在不同开服天数档还存在不同奖励。原生 19026 查询也未注册，本批接通已有客户端礼包抢购入口，没有启用尚未审核的通用活动候选。

`snapup.ts` 与原客户端一致，取最后一个匹配的开服天数档，再过滤等级；付款和发货均按精确 gift_id、价格与当前档校验。缺少开服锚点、无商品、未达等级、错误奖励或配置时拒绝。活动列表和 19026 使用相同的北京时间周一窗口，19027 推送实际购买 SKU 和次数。

每个角色使用 snapupWeek 保存周额度。首次观察将无日期旧次数绑定本周，不清掉已有购买；跨周仅重置配置中的抢购 SKU，其他礼包保留各自周期。未来周拒绝购买，不倒退重置。查询只投影新周零次数，不修改 SQL 或提交其他 pending。实际充值沿用 Player 事务：金额、VIP、奖励、次数和成功通知一起提交，部分 SQL 写入失败完整回滚后可重试。整批购买先校验总额度。

查询和购买检查 SQL 及缓存，保护坏 JSON、null、数组和非法次数；跨周福利修复也先校验，避免坏次数被清成新额度。未知开服时间不猜奖励档。默认本地模拟充值仍沿用既有访问限制，本批未接入真实支付。

验证命令（server 目录，Windows / Node.js v24.22.1）：

```powershell
node --test tests/snapupSkuIdentity.test.ts tests/welfareEconomy.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --snapup-sku
```

29 个新增测试覆盖同价 44/46/211、150/180/250 天的 201 变体、等级、配置、周切换、旧档、未来周、批量额度、只读 SQL/缓存和部分保存失败。接续复跑相关 116 项通过。此前完整 3477 项通过、0 失败、0 跳过；最终接续复跑结果见下方发布记录。本机原始证据保存在忽略目录 `server/data/runtime-verification/`，不提交账号和数据库。

原客户端工具使用独立 20150/20151、新建数据库和客户端覆盖目录；正常六项、实际停服同库重启五项。实际鼠标购买 SKU46 两次、同价 SKU211 一次和第150天 SKU201 一次，精确奖励弹窗、原生已售完按钮、第三次请求拒绝均核对；累计金额1182，冷恢复次数46=2/211=1/201=1及背包、货币、周期逐字段相等。另核对无日期旧限购、低等级、未来周角色两轮拒绝。正式9000/9001、原存档、时钟和备份未改。

补充：比较式类型检查仍有基线已存在的两项诊断（activity/common.ts 的 Player 路径、welfare.ts 的 30115 字面量类型），本批未新增诊断，不声称全仓类型检查通过。下一步继续审核未合入的活动/跨服候选及主线经济边界；小时级稳定性仍按既定要求暂缓。

接续最终复跑：相关116/0（983.5707ms），完整3477/0/0跳过（158249.9322ms），日志为 snapup-sku-resume-focused.log / snapup-sku-resume-full.log。原客户端正常6项/冷5项通过，NATIVE_OK；新证据目录 snapup-sku-identity/optimization-1793587348815，日志 snapup-sku-resume-native.log。冷截图06-cold-original-sold-out.png已实看，原生2/2已售完与另一同价商品1/3正确。两轮页面、原生派发及资源请求错误检查通过。以上只证明本机隔离验收，不代表正式实例已部署。

业务提交：`478ae22`。接续前fetch核实 origin/main 为96ada3b，协作者仍ac98e01；未引入其他候选。

主线合并 `fc77c64`；合并后运行时与被测工作分支差异为空，server目录复验116/0（1859.9637ms），日志snapup-sku-merged-tests.log。首次误从仓库根运行导致相对配置路径失败，已改按文档从server运行通过；该轮不计入业务回归结论。
