# 自选神器自身持久状态保护（2026-11-04）

验收与合并复验通过，发布主线。负责人Codex，基线`3e735f2`，独立分支`codex/artifact-choose-state-20261104`；远端核实一致，起始工作树干净，Windows/PowerShell/Node24.22.1。

四份SQLite坏JSON/字符串total暖冷仍扣10张1000270寻宝符、发奖并覆盖，冷total拼成字符串010，`artifact-choose-state-probe/probe-1793804141399/report.json`。另三份selected180，冷SQL/pending的30档发5张无关1000180券，暖缓存覆盖坏选择原文，`artifact-choose-selected-probe/probe-1793804625673/report.json`。

正式278基线14通过/264失败（2060.2339ms），`artifact-choose-state-baseline01.log`。新增398专项通过（2676.2652ms），`artifact-choose-state-dedicated01.log`；初相关876/0（7977.9618ms）、扩大12文件1099/0（13219.6249ms），`artifact-choose-state-target01/02.log`。包括坏类型、已知期候选身份、实际SQL/pending独立来源、五种后台保存、登录/顶号、共享入口/type15、只读旧字段、部分SQL写后回滚、viewed标记、选择切换/30档5碎片/100抽完整神器及低等级拒绝已选高阶神器。

最小实现新增`artifactChooseStateValidation.ts`：核心total沿用int16，原身份/时间int32，sinceAncient保留非负安全历史，claimed合法未知和重复历史保持；daily及viewed旧可选字段保留，不自动修复坏档。已知期selected属于该期原四个配置候选，未知旧期原迁移保持。选择可用奖池过滤/等级在原服务保留，不因schema重写历史；显式GameData传入读取确保后续普通读不削弱归属守卫。

1. [x] 同步、隔离复现与正式失败基线。
2. [x] 自身状态读取/保存、19380/81/82/83/85、19002及type15、登录绑定前边界，保留原规则。
3. [x] 398专项、1099相关已通过，完整10430/0（591948.7375ms），`artifact-choose-state-full01.log`。
4. [x] 当前自然日新原生正常6/真正冷1、旧新将正常6/真正冷1通过；当前关键奖励与冷拒绝/十连、旧金抽额度图已实看。
5. [x] 实施分支805a4b6已发布，主线合并9d93670且运行时树一致，合并后扩大12文件1225/0（14120.9539ms），`artifact-choose-state-merged01.log`；入口及计划已更新，最终检查/推main核实后继续。持续目标active，单批不结束目标。

原220/2000元宝与券优先、付费每抽5000锻器石、四候选可用完整奖池过滤、等级80/160、100抽选中完整神器/碎片不清保底、24小时免费、日1000和原周历不改。正式9000/9001、数据库/备份、系统及游戏时钟保持。测试/验收affinity3/Idle共享两核，浏览器串行，不跑长稳定性。

业务`e3ee7b2`。新原生首轮`artifact-choose-state-native01.log`在面板就绪等待120秒超时，未计通过：脚本误用新将的`m_curModel`路径，原神器面板实际为`v.info`。修正验收脚本后重跑，不改业务。

第二轮`artifact-choose-state-native02.log`等待19383失败，未计通过：神器面板为五个独立累计按钮，脚本点progressAwardGroup0为已领10档，进入预览；30档应点progressAwardGroup1。修正真实按钮索引重跑，业务保持。

第三轮`artifact-choose-state-native03.log`已通过坏选择/顶号/设置与断线保档、修复鼠标改选/30档5碎片和完整神器动画，随后工具持有数断言失败：原业务`artifactCountOf`按历史owned、实际背包、装备取最大值，脚本只读历史owned。修正工具与现有领域口径一致；实际物品结果和专项已验证，不更改奖励存储。

第四轮`artifact-choose-state-native04.log`已通过上述所有真实操作和完整持有数断言，旧档免费操作后工具预期viewed自动true失败；原19382并不写viewed。修正为缺字段继续保留，另显式19385应只改viewed，保持原协议职责；不改业务或自动建档。

最终执行`node tools/runOptimizationAcceptance.cjs --artifact-choose-state`，独立20950/20951、OPEN_TIME=0，三个角色及当前自然日期，正常6/真正冷1通过，`artifact-choose-state-native05.log`与`artifact-choose-state/optimization-1793806643498`。真实鼠标改选第二候选、30档准确5个轩辕剑碎片、十连100抽完整神器模型/实际持有、旧缺daily/viewed免费抽及显式19385、220元宝单抽完整炼妖壶与5000锻器石整奖均通过。坏selected180不扣费/不发无关券，顶号及普通设置/断线保留证据；坏JSON停服同库重启拒绝绑定，行级修复后恢复十连、不重复30档、付费完整神器仍持有。关键截图已实际查看。

旧新将回归`node tools/runOptimizationAcceptance.cjs --new-hero-state`正常6/真正冷1通过，`artifact-choose-state-old-newhero01.log`与`new-hero-state/optimization-1793806889936`；冷后金抽20次仍拒绝、元宝9750及日1/1000图已实看。正式实例/时钟保持。

下一项仅取证：神器宝阁坏JSON/字符串total暖冷四份SQLite仍扣10寻宝符并覆盖，冷total为字符串010，`artifact-pavilion-state-probe/probe-1793806036419/report.json`。忽略目录123草案旧版8通过/115失败，`artifact-pavilion-state-draft-baseline01.log`。待发布后从最新main独立分支实施，保留19071/72/73、type11、100完整神器及所有免费/券/元宝抽均按原配置附赠锻器石的语义。
