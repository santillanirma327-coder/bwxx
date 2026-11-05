# 困难塔永久通关与宝箱来源（2026-11-06）

持续目标active，分支`codex/hard-tower-progress-authority-20261106`，基线`a035268`。

1. [x] 新44项基线43失败/1正常领奖通过，`hard-tower-progress-baseline.log`。暖缓存遮蔽坏层数/坏领取历史，旧缓存能覆盖较新通关层或撤销已领奖；部分冷坏值可进入奖励结算或抛异常。未把有res成功和SQL覆盖当作合法迁移。
2. [x] 新`hardTowerProgressStateValidation.ts`纳入已有rgman完整SQL/pending与保存守卫。hard_pass必须非负安全整数且不超过实际困难配置上限；draws为唯一数值ID数组、最多120项、只能原宝箱配置且不能高于已通关层。永久层不可降低、原领取历史不能删除，跨上海日界也不例外。缺字段/空历史可读，显式世界入口初始化缺失层0/领取空数组/布阵空对象并保留metadata，纯读取不落盘。
3. [x] 所有已有困难入口、后台/登出/停服保存及10006/10007绑定前都保留完整次数+通关守卫；不存在“次数读取覆盖通关validator”的弱化。无客户端改动，协议与原500材料里程碑配置不变。排行榜仍只读永久层投影，不增加查询。
4. [x] 专项55项，包含暖/冷/pending坏值、较新层及历史、真实领取500一次、部分SQLite写失败后内存/SQL/奖励回滚、旧字段初始化、跨日不撤销永久历史、六组登录/接管与修复重试。最终相关389/0，`hard-tower-progress-related02.log`，28650.7145ms。全仓`hard-tower-progress-full02.log`13254/0，无跳过，143377.6171ms；初全仓13243/0也通过。
5. [x] 原生`--hard-tower-progress-authority`独立21220/21221，`hard-tower-progress-native01.log`暖/停服同角色冷通过。目录`server/data/runtime-verification/hard-tower-progress-authority/optimization-1793901436048`，暖`progress-browser-1793901437367`、冷`progress-browser-1793901460212`。真实宝箱领取鼠标拒字符串层/重复或空历史/未过层领取记录/较新层与历史，SQL不覆盖且无奖励；修复后精确500材料及历史10/20；原加号再购买20，580元宝。冷保持580元宝/500材料/历史，原控制器重领拒绝，坏通关存档重新登录拒绝。两份报告错误/网络失败数组空，关键截图已实看。
6. [x] 既有次数来源套件复验`hard-tower-progress-quota01.log`暖冷通过，目录`optimization-1793901640015`；上海日界`hard-tower-progress-clock01.log`暖冷通过，目录`optimization-1793901639828`，隔离时钟均恢复。正式实例、数据库、系统时钟保持不变。
7. [x] 文档资源1192/0、工具语法及diff通过。
8. [x] 实施90cf03a，合并16a7a1f；均已推送，ls-remote核对实施分支及origin/main。

在server目录运行：

```powershell
node --test tests/hardTowerProgressAuthority.test.ts tests/hardTowerQuotaAuthority.test.ts tests/hardTowerWorldClock.test.ts tests/hardTower.test.ts tests/dungeonEconomy.test.ts tests/rank*.test.ts tests/towerSettlement.test.ts tests/towerBuffs.test.ts tests/hardTowerPurchaseClient.test.ts tests/runningManClientEvents.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --hard-tower-progress-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-quota-authority
node tools/runOptimizationAcceptance.cjs --hard-tower-world-clock
```

产物位于忽略的server日志和runtime-verification目录。本批没有把原近似敌方阵容称为原服实证，也没有宣称布阵或战报来源已具有完整结构守卫；后续按复现证据继续推进。
