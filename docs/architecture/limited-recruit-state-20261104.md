# 限时招募自身持久状态保护（2026-11-04）

状态：业务 `7d3d0a6`，172专项、604扩大相关、完整9494/0及新原生5/真正冷1、旧酒馆5/真正冷1通过。实施 `11b7784` 已发布，主线合并 `9d29140` 且运行时树一致，合并后604/0（11197.0102ms）。负责人Codex；基线 `603a9e2`，分支 `codex/limited-recruit-state-20261104`，主线与远端已核实，起始工作树干净，Windows/PowerShell、Node.js24.22.1。

## 范围与依据

当前自然日四份独立SQLite证实限时招募坏JSON及 `total: "0"` 暖/冷十连仍成功，券30变20、武将1变11且覆盖原证据，冷字符串累计还被拼成 `"010"`。报告 `server/data/runtime-verification/limited-recruit-state-probe/probe-1793795111458/report.json`，`limited-recruit-state-preflight01.log`。123项忽略目录草案旧版28通过/95失败（6922.4537ms）；草案累计请求误用无配置的20档，正式专项纠正为真实10档并重新记录基线，不将草案领取统计当作完整正向验证。

本批限于limitedRecruit自身根/进度/领取数组/可选日配额schema及真实SQL/pending、保存、绑定前、19036/19037/19039与共享12390/19002边界。默认核心字段遵循现行服务，缺失可选日字段/空旧日期、未知合法历史领取及metadata按实际语义保留。正常跨期投影、日配额回退保护、原费用/卡池/附赠经验/十连最低四星/60次UP/领取奖励保持；不改本地活动周历、24小时免费、等级门槛、日上限或时钟。

## 计划与验收

1. [x] 核对四份SQLite、共享入口/统计调用与原服务周期/配额语义。
2. [x] 修正并提升正式专项，先跑旧实现基线，再补最小校验和拒绝边界。
3. [x] 验证正常/坏SQL/坏pending、旧档/迁期/跨日、全部费用/累计奖励、写后失败/精确重试、后台保存、登录/重连和共享入口/统计隔离。
4. [x] 必要完整回归，当前自然日原客户端鼠标招募/累计领奖/坏档拒绝及修复、真正停止同库重启，关键截图实际查看。
5. [x] 实施分支已发布、主线合并且604相关复验通过；入口/验收和持续计划同步，最终文档检查后推main核对远端，再接续已复现主线缺口。

正式9000/9001、玩家库/备份与系统/游戏时钟不动；测试和浏览器共享affinity3/Idle两核预算，浏览器串行，不执行长时稳定性测试。未通过不称交付。

## 实现与实际验证

- 核心根对象和start/unique/total/sinceUp/freeAt、领取数组按原服务结构验证；total沿原int16上限32767，绝对时间/ID沿原int32。sinceUp保留合法非负历史值，不另加59限制；未知合法历史领取、重复已领、metadata保持。可选dailyDay/dailyUsed允许缺失，空旧日期保留；存在时要求实际日历和原int32非负计数，合法未来日期继续沿原回退保护。
- 共享读取校验实际SQL/pending并注册自有Repo保存保护；19036坏档空关闭、19037/19039坏档安全失败，不从坏源构造失败尾包。19002在创建隔离投影前检查实际源，仅关闭本入口；12390坏源保留其他统计并以7类0/0关闭额度。登录/重连在绑定/顶号和奖励前拒绝，修复可原协议重试。原跨期/日界只在合法源上运行，不用迁移抹掉坏证据。
- 正式123项修正为原10档请求后，在基线603a9e2上8通过/115失败（1554.5405ms），`limited-recruit-state-baseline01.log`。首轮四份相关399通过/0失败（4808.1922ms），`limited-recruit-state-target01.log`。
- 最终172专项通过/0失败（3068.1721ms），`limited-recruit-state-extra02.log`；初扩展171/1是断言误把绑定/未绑定的同类奖励堆当一堆，修为汇总原同类实物数量，原业务不改，`limited-recruit-state-extra01.log`不算通过。
- 扩大12份相关604通过/0失败（11568.4035ms），`limited-recruit-state-target03.log`；覆盖普通/限时/新将/自选招募、序号、公共活动经济/查询边界、预览及登录经济/票据。中间命令547/0未实际涵盖误写的不存在文件名，不作为扩大覆盖依据。
- 完整 `node --test --test-concurrency=1 tests/*.test.ts` 在业务 `7d3d0a6` 上9494通过/0失败/0跳过（518247.434ms），`limited-recruit-state-full01.log`。
- 当前自然日新原生 `node tools/runOptimizationAcceptance.cjs --limited-recruit-state` 正常5/真正冷1通过，`limited-recruit-state-native02.log`，证据 `limited-recruit-state/optimization-1793797272791`。隔离20920/20921专库，OPEN_TIME=0只沿原本地活动回退政策，实际世界时钟未改；原鼠标10档/十连坏源拒绝、共享入口与统计关闭、顶号/无关设置/真实断线保留证据；修后原鼠标10档完整2券且拒重，十连连续唯一10将、10券、50000经验、60次UP/最低四星与精确日配额；旧缺日字段原免费单抽不扣券。真正停止同库重启先拒绝坏JSON登录，修复单行恢复所有精确状态再原鼠标十连，已领10档仍拒重。页面/资源/原派发错误均0。2券整奖、修后UP十连22/10与冷后十连12/10及配额10/1000、20/1000三图已实际查看。
- 原生首轮失败 `limited-recruit-state-native01.log`：先重新拉坏源关闭信息再点领取，原按钮按关闭状态打开预览而不发19039，等待超时。已实看失败截图并改为在原健康已渲染界面注入后直接真实鼠标点击；成功动作继续原信息刷新。只修验收时序，不改业务/客户端；首轮不算通过。
- 旧酒馆原生 `node tools/runOptimizationAcceptance.cjs --recruit-state` 正常5/真正冷1通过，`limited-recruit-state-recruit01.log`，证据 `recruit-state/optimization-1793797507877`，保留坏源/旧字段、原十连/免费及真实冷恢复；未运行带历史改时钟命令的旧限时工具。
- 文档/资源初检1015项0失败，`limited-recruit-state-handoff01.log`。发布分支后合入最新main，核对运行时树一致并复验604相关，更新入口后推main并核实远端。
- 合并后同12份相关604通过/0失败（11197.0102ms），`limited-recruit-state-merged01.log`。`server/src`、`server/tests`、`server/tools` 与已验工作分支树一致；最终 `node ../tools/verify_handoff.js` 文档/资源1018项0失败，`limited-recruit-state-handoff02.log`。发布main并核对远端引用后进入下一批。

## 下一批候选（仅复现）

自选新将招募自身坏JSON/字符串累计，在当前自然日暖/冷四份SQLite仍十连成功，1000290券30变20、武将1变11并覆盖原证据，冷字符串total被拼成 `"010"`。报告 `hero-choose-state-probe/probe-1793797741574/report.json`，`hero-choose-state-preflight01.log`。本批不修改自选模块；主线发布后另起分支核对选择/迁期/领取与共享查询，再确定最小修复。
