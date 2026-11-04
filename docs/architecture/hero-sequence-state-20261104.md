# 武将生成序号与付费招募原子边界（2026-11-04）

状态：业务 `8b85a0f`，专项、相关、最终完整、新原生和旧大阵容原生回归通过；实施分支 `8a51b14` 已推送，主线合并 `eaa4da4` 且 `server/src`、`server/tests`、`server/tools` 树一致。负责人 Codex；基线 `e5075ef`，分支 `codex/hero-sequence-state-20261104`。

## 范围与依据

接续上一批交接的四份独立 SQLite：`next_id` 为1（与现有武将碰撞）、0、4294967295、4294967296时，原十连仍扣10张十年杜康，保存重复、零或越界武将身份。原报告在忽略目录 `server/data/runtime-verification/hero-sequence-probe/probe-1793768691242/report.json`，复现脚本 `hero-sequence-probe.mjs`。

本批检查共享 `addHero` 分配和所有调用方的原子事务，不改奖池、费用、保底、容量或正式存档。预计修改共享序号校验/分配、相关专项、隔离原生验收工具与路由，以及进度文档。旧字段和合法数字字符串须先核对现行行为再明确兼容策略。

## 验收条件

- 旧实现对新增专项给出实际失败证据；修复后正常生成唯一、可由原协议表示的身份。
- 独立检查实际 SQL 与 pending，坏序号不得被健康缓存遮蔽；拒绝及部分保存失败不扣券/元宝、不推进保底/冷却/进度、不发成功通知，保留原证据和无关 pending。
- 合法旧档、元宝/券/友情/积分招募、碎片及活动共用入口按实际影响回归；真正冷恢复核对精确数量和余额。
- 专项、相关、必要完整、原客户端和真正同库重启均通过才发布合并；未执行项明确保留。

正式实例、玩家数据、时钟和备份不动。测试/验收共享 affinity3/Idle，两逻辑核心，浏览器串行。

## 实现与兼容

- 原 `recv.json` 的20000/20001/20002武将实例ID实际为int32，取正整数范围1..2147483647；生成最后一个后仅保存2147483648为“已耗尽”游标，后续获取拒绝，列表仍可读。
- 新共享 `heroSequenceState` 检查分配时名单身份的正数、int32、唯一性及游标高于现有ID；独立检查SQL和pending，不静默跳过碰撞或重编号。`addHero`不再先自增游标；历史观察通过后才安装新数字游标和武将，原费用/奖池/容量/保底保持。
- 非空数字字符串仍按原`++`数值语义读取，成功结算才规范为数字。已有模块缺cursor、零/未知数字身份及其他旧字段保持原读取；只有获取新武将时要求无歧义身份。真正缺失的hero模块仍从1开始，绝不拿坏模块当缺省。
- 原共享保存校验在cursor改变时独立验证前后分配证据且禁止回退；普通hero读取重新注册校验也不会允许健康缓存覆盖较大的持久cursor或坏序号。合法向前pending可继续使用，不回退到旧SQL。
- 招募、碎片、限时/自选招募和混合活动整将奖励复用同一入口；原事务将费用、游标、名单、保底/历史和通知整笔回滚。

## 当前验证

- 首批旧实现对照：`node --test --test-concurrency=1 tests/heroSequenceState.test.ts`，79项，20通过/59失败（1269.3761ms），`hero-sequence-state-baseline02.log`。首轮测试夹具误用资源键已修正；不使用首轮统计。
- 早期扩大11份相关测试348通过/0失败（23702.7736ms），`hero-sequence-state-target03.log`。首两轮发现暖SQL更大cursor被健康pending倒写，已补前后验证和单调性；不是忽略失败。
- 最终扩大专项97通过/0失败（3829.0429ms），`hero-sequence-state-extra01.log`；含六类酒馆费用、两类活动的券/元宝/免费与SQL/pending、混合资源先发整将后失败、最后十个ID原协议编解码、保存保护和部分SQL回滚重试。
- 新原客户端 `node tools/runOptimizationAcceptance.cjs --hero-sequence-state` 正常4/真正冷1通过，`hero-sequence-state-native02.log`，证据 `hero-sequence-state/optimization-1793793254147`。原鼠标十连、暖SQL碰撞拒绝/无关保存/真实断线、最后int32十连/耗尽、旧碰撞可读但不获取均核对精确SQL；真实停服同库重启后3角色精确保留，正常角色继续原鼠标十连，坏/耗尽角色不扣费。页面/资源/原NetMgr分派异常为0。耗尽20券提示及冷后十连结果图已实际查看。工具使用原“跳过动画”设置，未改客户端；首轮未等完整招募动画导致后续按钮被原获得预览遮挡，已修验收时序，不计业务失败。
- 扩大含boss的相关383通过/0失败（101705.7694ms），`hero-sequence-state-target04.log`；三份修订夹具独立回归52通过/0失败（23944.638ms），`hero-sequence-state-fixtures02.log`。
- 完整首轮9153项，9150通过/3失败（625619.1666ms），`hero-sequence-state-full01.log`。旧boss强弱、40配方复用及tower弱阵容夹具把既发cursor回退；仅修三处测试夹具保留已发游标，原战斗/配方/结算断言保持。最终完整另跑，不把首轮标为通过。
- 旧大阵容原生 `node tools/runOptimizationAcceptance.cjs --legacy` 正常3/真正冷1通过，`hero-sequence-state-legacy01.log`。证据 `collaborator-fixes-audit/optimization-1793793458017`；原893名单经招募到904、VIP13容量950扩为955，矿场/英魂货架及购买保留；同库重启后矿场和英魂集市截图已实际查看。
- 最终完整 `node --test --test-concurrency=1 tests/*.test.ts` 9153通过/0失败/0跳过（450135.9681ms），`hero-sequence-state-full02.log`，运行版本为 `8b85a0f`。原生工具及路由 `node --check` 通过。未对正式实例、数据库、备份或时钟执行任何操作；独立原生工具已清理自有服务。
- 合并后 `node --test --test-concurrency=1 tests/heroSequenceState.test.ts tests/hero.test.ts tests/heroCapacityState.test.ts tests/heroCapLegacyRecruit.test.ts tests/recruitEconomy.test.ts tests/achieveHeroIdentityState.test.ts tests/heroConversion.test.ts tests/boss.test.ts tests/towerSettlement.test.ts` 360通过/0失败（35521.5996ms），`hero-sequence-state-merged01.log`。`node ../tools/verify_handoff.js` 文档/资源1010项0失败，`hero-sequence-state-handoff02.log`。发布主线并核对远端引用后开下一批。

## 下一批已复现候选（本批不实施）

招募自身模块坏JSON或 `pityCount: "29"` 的暖/冷四份SQLite均返回十连成功、扣10张名将券并覆盖原证据；`recruit-state-probe/probe-1793793702235/report.json`、`recruit-state-preflight01.log`。忽略目录草案116项旧版1通过/115失败（1575.2569ms），`recruit-state-draft-baseline01.log`。本批完整/发布后另建分支，核对05:00冷却/30保底/可选旧字段兼容、SQL与pending和后台保存/绑定前边界，不改费用、奖池及固定1000积分门槛的既有初始化规则。
