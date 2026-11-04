# 酒馆招募自身持久状态保护（2026-11-04）

状态：业务 `b94b6f3`，169专项、503扩大相关、完整9322/0及最终新原生5/真正冷1、旧序号4/真正冷1通过。实施 `0de4ade` 已推送，主线合并 `30617c7` 且 `server/src`、`server/tests`、`server/tools` 树一致，合并后503/0。负责人Codex，基线 `e1c7039`，分支 `codex/recruit-state-20261104`。已核实主线发布和干净工作树，Node.js24.22.1，Windows/PowerShell。

## 范围与证据

四份独立SQLite已确认招募模块坏JSON和 `pityCount: "29"` 在暖/冷状态仍十连成功、扣10张名将券并覆盖损坏证据。报告 `server/data/runtime-verification/recruit-state-probe/probe-1793793702235/report.json`，日志 `recruit-state-preflight01.log`。忽略目录草案116项旧版1通过/115失败（1575.2569ms），`recruit-state-draft-baseline01.log`。

本批只补recruit自身schema、实际SQL/pending、保存和登录绑定前边界，配套专项/原生工具与进度文档。保留可选旧字段、metadata、原费用/奖池/30保底/05:00免费和固定1000积分门槛的既有合法初始化；缺失模块的纯查询继续不建档。缺失旧计数在隔离查询中按0投影，只在真实成功交易中更新实际相关字段，不默默覆盖已有坏类型。

## 验收条件与计划

1. [x] 四份SQLite复现及116草案旧实现失败证据。
2. [x] 扩大正式169专项：坏JSON/根/可选字段，暖SQL/冷SQL/pending、全部费用、信息无副作用、保存/事务/批量保护、部分写回回滚和原协议重试、登录/重连/顶号前拒绝。
3. [x] 最小校验与调用边界修复，专项及相关通过，缺字段/metadata兼容保留。
4. [x] 必要完整回归、原客户端鼠标招募/拒绝/修复重试、真正停止同库重启及关键截图实看。
5. [x] 工作分支已发布、合并主线且503相关复验通过；同步入口记录，文档检查后推送main并核实远端，再继续下一项有证据的主线缺口。

正式9000/9001、玩家数据库/备份及系统/游戏时钟不动；测试和浏览器共享affinity3/Idle，浏览器串行，不执行长时稳定性测试。失败如实记录，未满足验收不发布为完成。

## 实现与实际验证

- `recruitState` 只要求根对象，存在的warFreeAt/famousFreeAt/pityCount为非负安全整数，warFirst为0或1。缺失字段、零、合法非负历史计数及metadata保留，不强加新保底范围或重置旧证据。读取时缺字段用0投影；成功交易只更新原本相关字段。
- 30401/30402创建隔离投影、初始化门槛或任何费用前独立验证实际SQL/pending，并给自有Repo注册保存校验；坏信息不发正常包，坏招募发合法空失败包而不从坏数据计算倒计时/保底。结算内再次校验，原事务回滚费用、名单、经验、积分、保底、冷却、任务和通知。
- 10006/10007在角色绑定、替换旧连接及任何登录奖励前检查recruit；损坏证据保留，修复后仍可原协议重试。健康信息注册的校验持续保护flush/saveAll/commitMutation/跨角色批量及直接Repo保存，不能让健康缓存覆盖坏SQL。
- 正式116首批在基线 `e1c7039` 上1通过/115失败（1433.329ms），`recruit-state-baseline01.log`；修复首轮四份相关237通过/0失败（12310.3959ms），`recruit-state-target01.log`。
- 最终169专项通过/0失败（1408.0904ms），`recruit-state-extra01.log`；包含各费用坏源拒绝、缺字段只读/成功精确更新、合法pending保底优先、部分SQL写后失败和首次缺模块恢复、冷热登录/重连拒绝及修复原协议重试。
- 扩大14份相关503通过/0失败（20390.677ms），`recruit-state-target02.log`。覆盖原招募经济、序号/容量/旧大阵容、三类活动招募、登录经济/票据/群组、预览、日常和充值边界。
- `node tools/runOptimizationAcceptance.cjs --recruit-state` 首轮新原生5/真正冷1通过，`recruit-state-native01.log`，证据 `recruit-state/optimization-1793794876854`。原鼠标名将十连坏源拒绝、顶号拒绝仍留原拥有者、无关设置事务及真实断线不覆盖证据；修复精确扣10券、发10将/200积分/50000经验并保留真实批内保底，缺字段旧档原免费首战将303010且无券消耗。真实停服同库重启先拒绝坏JSON登录，修复原行即可恢复所有精确状态并继续十连。页面/资源/原分派错误均0；修后十连、旧免费和冷后登录拒绝截图已实际查看。工具另补显式连续唯一ID断言，安排串行重跑。
- 补连续唯一ID断言后的最终新原生重跑5/真正冷1通过，`recruit-state-native02.log`，证据 `recruit-state/optimization-1793795141300`；冷后修复再鼠标十连和余额10/10截图亦实际查看。旧序号原生 `node tools/runOptimizationAcceptance.cjs --hero-sequence-state` 正常4/真正冷1通过，`recruit-state-sequence01.log`，证据 `hero-sequence-state/optimization-1793794992413`，涵盖旧数字字符串、末int32十将、耗尽/碰撞拒绝及真实同库重启。
- 最终完整 `node --test --test-concurrency=1 tests/*.test.ts` 在业务 `b94b6f3` 上9322通过/0失败/0跳过（586152.5297ms），`recruit-state-full01.log`。文档/资源初检1011项0失败，`recruit-state-handoff01.log`。冷截图仍有一张处在原翻牌/纹理加载阶段，工具改等原确认按钮可见且全部卡面纹理实际加载，不改客户端或业务，最终原生重跑后发布。
- 原纹理等待补验最终重跑正常5/真正冷1通过，`recruit-state-native03.log`，证据 `recruit-state/optimization-1793795470213`。正常十连/旧免费及冷后十连三图均实际查看，十张卡面完整呈现、20/10和10/10名将券及30/1战将券可读；只改验收等待，不改原动画、客户端或业务。所有正常/冷页面、资源和原分派异常为0。
- 合并后按扩大相关的同14份测试复验，503通过/0失败（19481.0726ms），`recruit-state-merged01.log`。共享入口文档已追加本批记录，最终 `node ../tools/verify_handoff.js` 文档/资源1014项0失败，`recruit-state-handoff02.log`。发布main并核对远端引用后进入下一批。

## 后续候选（仅复现，不混入本批）

限时招募自身坏JSON及 `total: "0"` 的暖/冷四份SQLite仍成功十连，30张券变20、武将1变11并覆盖损坏证据；冷字符串累计还被拼成 `"010"`。当前自然日、实际配置周期，未执行游戏/系统时钟操作。证据 `limited-recruit-state-probe/probe-1793795111458/report.json`、`limited-recruit-state-preflight01.log`。忽略目录123项草案在未修复限时模块上28通过/95失败（6922.4537ms），`limited-recruit-state-draft-baseline01.log`；包含暖SQL/冷SQL/pending、信息/招募/累计奖励及根/字段/领取记录/日期损坏。下批先独立核对原协议、周期迁移和日配额语义，再最小修复，不将候选当成已完成。
