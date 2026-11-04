# 神器宝阁自身状态保护（2026-11-04）

验收及合并复验通过，发布主线。负责人Codex，基线`a4c68de`，分支`codex/artifact-pavilion-state-20261104`。已fetch核实远端、起始干净；Windows/PowerShell/Node24.22.1。

四份独立SQLite坏JSON/字符串total暖冷仍扣10张1000270寻宝符并发奖、覆盖坏原文，冷total拼成字符串010，`artifact-pavilion-state-probe/probe-1793806036419/report.json`。正式123旧版8通过/115失败（1350.426ms），`artifact-pavilion-state-baseline01.log`。

最小业务`691bbf5`，新增`artifactPavilionStateValidation.ts`保护真实SQL/pending、五种后台保存、19071/72/73、19002目录/type11及登录绑定/顶号前。核心total按原int16，身份/时间按int32，sinceAncient保留非负安全历史；旧daily可选、未知/重复claimed及metadata保持。坏档不自动重建、不由缓存遮蔽、不扣费发奖。未知旧期沿用原迁期。

原level80、220/2000元宝/券优先、24小时免费、日1000、100抽原show_item完整神器、碎片不清保底、原五档和周历保持。尤其免费/券/元宝每抽均有原配置5000锻器石附赠，不能套用自选神器仅付费附赠规则。

1. [x] 同步分支、独立SQLite复现、123正式失败基线。
2. [x] 最小状态守卫及专项，扩大11文件944/0（11736.4637ms），`artifact-pavilion-state-target02.log`。
3. [x] 完整10607/0（618240.4803ms），`artifact-pavilion-state-full01.log`；新原鼠标正常6/真正冷1、旧自选神器正常6/真正冷1通过，关键图已实看。
4. [x] 实施4bc085b已推送，主线合并d951ba4且运行时树一致，合并后944/0（12390.2133ms），`artifact-pavilion-state-merged01.log`；入口文档/计划已更新，最终检查/推main核实后接续。

首相关183项180通过/3失败（2989.919ms），`artifact-pavilion-state-target01.log`：统计测试已改宝阁type11，但ordinary过滤仍残留旧type7，修正测试后扩大944全部通过。专项177覆盖schema、SQL/pending、后台、绑定/顶号、共享入口、旧字段和历史、部分写回与2000元宝十抽回滚、免费/券/元宝三种百抽完整神器和精确5000附赠。

原生第一轮`artifact-pavilion-state-native01.log`未计通过：已通过坏档/目录/顶号/断线保护、修复10档2券和完整神器模型，工具持有数参数残留自选模块selected字段；改为宝阁原config.show_item，仍使用领域持有数max口径，不更改业务。

测试/浏览器父进程affinity3/Idle、浏览器串行。独立20960/20961、OPEN_TIME=0和自然日期，未使用原旧验收工具中的改时钟指令。正式9000/9001、玩家库/备份、系统和游戏时钟保持，不跑长稳定性。持续目标active，单批完成后继续。

最终原生`node tools/runOptimizationAcceptance.cjs --artifact-pavilion-state`正常6/真正冷1通过，`artifact-pavilion-state-native02.log`与`artifact-pavilion-state/optimization-1793807771037`。原10档2券、券十连100抽完整伏羲琴及精确50000配置附赠、旧缺日字段免费完整伏羲琴+5000、实际220元宝确认完整神器+5000均通过；冷坏JSON拒绝绑定，行级修复后十连、已领10档拒重、三个角色完整持有及全部货币/日额保持。模型、免费/付费整奖、冷拒绝和冷十连图已实看。无页面/资源/原生异常。

旧自选神器`node tools/runOptimizationAcceptance.cjs --artifact-choose-state`正常6/真正冷1通过，`artifact-pavilion-state-old-choice01.log`与`artifact-choose-state/optimization-1793807983511`；冷十连整奖/日20/1000及剩81保底图已实看。

下一项仅取证：东汉秘宝坏JSON/字符串total暖冷四SQLite仍扣10张1000190券、覆盖，冷写010；`east-han-state-probe/probe-1793807855447/report.json`，原始探针留忽略目录。123草案旧版9通过/114失败（1377.1868ms），`east-han-state-draft-baseline01.log`，不将其当作已修复。
