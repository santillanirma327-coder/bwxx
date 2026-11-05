# 困难塔次数来源计划与验收（2026-11-06）

持续目标active。实施分支`codex/hard-tower-quota-authority-20261106`，基线`95a09b5`。

1. [x] 暖缓存遮蔽真实SQL坏次数、旧缓存覆盖较新购次及日期。新增42项基线全部失败，`hard-tower-quota-baseline.log`。负数、字符串、空值、越配置上限、消耗大于已购、无效日期均可被缓存或重置掩盖。
2. [x] 新`hardTowerQuotaStateValidation.ts`同时读取真实SQL及pending，不创建默认存档。每日free_used/buy/buy_used为非负整数，不超过实际世界配置和int16范围，buy_used不可大于buy；日期必须真实日历，兼容旧非补零日期、空日期和缺字段。日期不回退，同日三个已使用/已购计数不可降低。合法后续上海跨日允许重置，旧档仅显式世界入口初始化缺失计数。
3. [x] 统一11301至11312相关困难入口先校验；有res协议拒绝，面板/预览/记录/布阵查询无res协议不发假空数据。录像与奖励副作用之前拒坏源。仓储validator保护后台/登出/停服及无关事务的保存；登录10006/10007在角色绑定及替换旧会话之前拒坏SQL/pending。正常模式计数路径不变。
4. [x] 排行榜仅在已有批量只读投影取hard_pass，不调用带真实SQL守卫的次数getter，保留单批查询/零额外查询预算。相关初324/0；全仓初13189/0，无跳过，124201.9931ms。新增十个入口检查后最终相关334/0，`hard-tower-quota-related05.log`，27725.2183ms。
5. [x] 新原生`--hard-tower-quota-authority`独立21210/21211，`hard-tower-quota-native03.log`暖/冷通过。目录`server/data/runtime-verification/hard-tower-quota-authority/optimization-1793900155841`，暖`quota-browser-1793900157074`、冷`quota-browser-1793900178229`。真实鼠标确认拒绝负数/字符串/已耗大于已购/坏日期，保留SQL且不扣款或伪推面板；修复后精确20元宝购买；较新SQL buy2不被旧缓存buy1覆盖；同角色停服冷保留580元宝/已购1/可购2/metadata；重新加载原登录流程后坏SQL拒绝绑定。两份report passed，errors/nativeErrors/failedRequests均空；关键截图已实看。
6. [x] 原购次/扫荡套件`hard-tower-quota-purchase01.log`两轮通过，目录`optimization-1793899637707`。原日界套件`hard-tower-quota-clock01.log`两轮通过，目录`optimization-1793900013464`，clockRestored均true。正式实例、正式数据库与系统时钟均保持不变。
7. [x] 最终专项68项，相关334/0；全仓`hard-tower-quota-full02.log`13199/0，无跳过，124500.7173ms。文档资源1184/0、工具语法/diff通过。
8. [x] 实施ceffb33，合并f18ff79；已推送实施分支及origin/main，ls-remote核对一致。

原生工具失败记录：native01因连续确认时未等弹窗动画，命中检查拒绝鼠标，不放宽命中规则；native02暖及冷计数通过，但在已登录页调用connectServer不产生新的10006，因此坏登录步骤超时。native03等待动画并重新加载完整登录页后重跑，全程无跳过/不压制错误。

在server目录：

```powershell
node --test tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-quota-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-purchase
node tools/runOptimizationAcceptance.cjs --hard-tower-world-clock
```

日志及运行报告在忽略目录。本批只保护次数/日期来源，永久层、领奖历史、布阵和战报的合法结构及来源仍需独立复现评估，不宣称已有同等守卫。
