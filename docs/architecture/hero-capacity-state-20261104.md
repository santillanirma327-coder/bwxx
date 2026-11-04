# 武将扩位旧档与精确五格（2026-11-04）

业务提交`b50e9df`。负责人Codex；基线`a57327c`，分支`codex/hero-capacity-state-20261104`。本批只处理武将容量字段和S20007结算。用户要求完成本批后收束，下一批不实施；持续目标已清除，bwxx自动续跑已暂停。

## 复现与依据

四份真实SQLite探针确认：`max_num:"100"`扣100元宝后容量从100涨成1005；`buy_count:"0"`写成`"01"`；缺失max_num成功后落盘null；缺失buy_count无法购买。证据位于本机忽略目录`server/data/runtime-verification/hero-capacity-state-probe/probe-1793765651968/report.json`，日志`hero-capacity-state-preflight01.log`。

原客户端`HeroCtrl.openHeroBuyGirdUi`、`HBuyGUi.clickOkBtn`和`HeroConst.HBUYGMLS_SGC`明确每次五格，费用依次100/100/150/200/250/300，后续300。R20007的max_num和buy_count均为有符号int16。已有`heroCapacity`支持旧数字字符串，并按VIP基础容量加`max(buy_count*5,max_num-100)`保留已买格子；沿用这一合法旧档语义。

## 实现

- 共享`heroCapacityState.ts`解析缺失字段和非空数字字符串为非负安全整数；读取不改写。null、布尔、容器、空串、非整数、负数和不安全整数明确拒绝。
- 复用`heroProgressValidation`对真实SQL/pending和后续保存施加相同约束，避免新扩位校验被后续武将读取替换。显式坏容量由旧的静默回退改为拒绝，旧NaN回归相应明确断言；合法缺省与数字字符串继续兼容。
- S20007在`commitMutation`内读取/验证武将和真实SQL/pending钱包，按原购买次数计价，成功才将`max_num=max(100,旧值)+5`和次数+1写为数字。此规则在旧容量主导或次数主导时均精确+5。
- 余额不足、坏证据、协议上限或部分SQL失败整笔回滚，保留缓存/dirty、缺失模块、原旧字段和其他pending。失败不读取真实玩家来创建默认；失败响应也限制在int16范围。提交成功后才安装成功响应数值。

## 验证状态

- `node --test --test-concurrency=1 tests/heroCapacityState.test.ts`旧版对照：92项，10通过/82失败，2660.0533ms，`hero-capacity-state-baseline02.log`。首轮编码器调用缺少ByteWriter已修正，首轮不作业务失败统计。
- 专项及已有容量/旧档招募/武将经济：116通过/0失败，25973.1085ms，`hero-capacity-state-target01.log`。
- 完整回归`node --test --test-concurrency=1 tests/*.test.ts`：9056通过/0失败，822214.3436ms，`hero-capacity-state-full01.log`。
- 原客户端`node tools/runOptimizationAcceptance.cjs --hero-capacity-state`：重跑正常4/真正冷1通过，`hero-capacity-state-native02.log`，`hero-capacity-state/optimization-1793768256135`。两类旧档原鼠标连续三次精确增加15格/扣350元宝；不足时原字段/余额保持，补足后原按钮成功一次；暖坏SQL拒绝并经无关保存和断线保持；真实停服重启后冷坏档绑定前拒绝，修复后三角色精确恢复。三次后650元宝/下一价200、冷坏档提示和缺字段角色冷后确认图已实看。首轮弹窗已经显示，但验收误查普通视图缓存；原实现实际使用m_upViewCacheGroup，工具已修正。首轮不计为业务失败。
- 原893/770、VIP13招募和扩位及真正冷恢复：`--legacy`第三轮正常3/真正冷1通过，`hero-capacity-state-legacy03.log`，`collaborator-fixes-audit/optimization-1793768731725`；904名武将、955容量及旧矿/货架精确保留，冷货架图已实看。前两轮受共享低资源下大名单初始化和响应等待影响，30秒进场/20秒响应超时；工具统一120秒有界窗口后通过，未改业务。

测试及浏览器共享affinity3/Idle预算；20890/20891、新数据库/覆盖资源目录；旧回归19760/19761。正式9000/9001、玩家库、系统/游戏时钟和备份不改。完整、新原生、旧原生已通过。原武将列表“＋”和确认的完整鼠标路径最终正常4/真正冷1通过，`hero-capacity-state-native04.log`，`hero-capacity-state/optimization-1793769816944`；缺字段角色1/115容量、650元宝、下一价200截图已实看。补验首轮将该视图页容器误写为m_pageGroup，实际为mPageG，修正后通过；不作为业务失败。后续只完成本批发布、合并和复验。

## 发布与交接

实施分支`535d4c1`已推送；主线合并`5f3fd6e`，与实施分支的server/src、server/tests和server/tools树一致。合并后`node --test --test-concurrency=1 tests/achieve*.test.ts tests/weaponEconomy.test.ts tests/heroCapacityState.test.ts tests/heroCapacity.test.ts tests/heroCapLegacyRecruit.test.ts tests/heroEconomy.test.ts tests/recruitEconomy.test.ts`复验2944通过/0失败（98992.1681ms），`hero-capacity-state-merged01.log`。本批已满足交付条件，最终发布main并读取远端引用核实。文档/资源当前1007项0失败。

下一候选仅复现未实施：武将next_id碰撞、零或uint32越界时，原十连仍消耗10券并落盘重复/越界身份。四份独立SQLite在忽略目录`server/data/runtime-verification/hero-sequence-probe/probe-1793768691242/report.json`，探针脚本`hero-sequence-probe.mjs`，日志`hero-sequence-preflight01.log`。用户要求本批后收束，新对话再决定并实施。
