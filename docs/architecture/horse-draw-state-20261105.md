# 决胜马庄子状态保护与滚动计划（2026-11-05）

负责人 Codex，分支 `codex/horse-draw-state-20261105`，基线 `fb121b0`，业务 `b3cfee4`。沿用本聊天既有持续目标，单批完成后继续下一处有证据的问题，常规技术选择自行决定。正式实例、正式存档与时钟保持。

1. [x] SQLite 独立复现：字符串 `activity.charger.total` 暖冷仍扣十券并覆盖原文，冷写成 `010`。根坏 JSON 已被公共保护拒绝，不重复计为缺口。证据 `horse-draw-state-probe/probe-1793810763950/report.json`。
2. [x] 最小修复自身真实 SQL / pending 校验、共享 activity 后台保存、30611/12/13 与绑定 / 顶号前保护，保持旧可选字段、历史和原费用 / 奖池 / 20 元宝抽门槛；缺领取列表只在真正领奖成功时初始化，未来日期额度保持。马庄未注册共享抽取统计，不将该项列为新增覆盖。
3. [x] 扩大相关 656 通过、0 失败，`horse-draw-state-target02.log`（9105.8939ms）。
4. [x] 完整 11141 通过、0 失败、0 跳过，`horse-draw-state-full01.log`（537684.2198ms）。
5. [x] 新原生正常 6 / 真正冷 1 已通过，`horse-draw-state-native02.log` 与 `horse-draw-state/optimization-1793813586902`。2 张相马牌累计整奖、220 元宝单抽 5000 青草和 150 马魂、冷拒绝提示及修复后十连整奖截图已实看。旧东汉秘宝正常 7 / 真正冷 1 通过，`horse-draw-state-old-east-han01.log` 与 `east-han-state/optimization-1793813759068`，冷后完整十连整奖图已实看。
6. [x] 实施 `6479429` 已推送，主线合并 `08ea589`，运行时与验收分支一致；合并后 7 个实际测试文件 688 通过 / 0 失败（7959.7598ms），`horse-draw-state-merged01.log`。共享入口及计划已同步，文档检查、最终推送与远端核实完成后继续。
7. [x] 后续 `activity.jade` / `pjsets` 子状态已分别复现、修复并发布（`ca60b2d`、`a666144`）；共享保存守卫、专项、完整回归、原生和真正冷启动均通过。

原生首轮 `horse-draw-state-native01.log`：已通过字符串 total 原鼠标抽取 / 阶段拒绝、真实顶号保留旧连接、普通设置与断线保留坏原文。随后工具仅映射青草 75，漏算马魂 74 的钱包差额，断言 `0 !== 900`，该轮不计通过。按实际资源映射修正核对工具后运行 native02，不据此改变业务奖池或奖励数量。

原生使用独立 20980/20981、OPEN_TIME=0、自然日期和三个隔离角色；测试父进程 affinity3 / Idle，浏览器串行。原始 SQLite、日志、截图留在本机忽略目录 `server/data/runtime-verification/`。

下一批证据：天工原石 `activity.jade.total` 字符串暖冷各一份 SQLite 仍扣 10 张 1000380 券并覆盖，冷写 `010`。同探针根坏 JSON 暖冷各一份已被公共保护拒绝，未算缺口。`jade-draw-state-probe/probe-1793813678823/report.json`；六入口初步草案 318 项旧版 14 通过 / 304 失败（2332.3493ms），`jade-draw-state-baseline01.log`，留在忽略目录，当前未修改该业务。
