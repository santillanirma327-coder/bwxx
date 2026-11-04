# 成就武将身份字段来源保护（2026-11-04）

负责人Codex，基线3416cc2，分支`codex/achieve-hero-identity-state-20261104`。正式实例、玩家数据、系统/游戏时钟和备份不改；共享affinity3/Idle两逻辑核心预算，浏览器串行，长期稳定性暂缓。

四份SQLite单武将探针确认：hero.heroes唯一元素的id或base_id变成字符串后，暖/冷401仍发50000铜钱并标记已领，坏原文保持；日志`achieve-hero-identity-state-preflight02.log`，证据`achieve-hero-identity-state-probe/probe-1793761421138`。原createHero、背包招募及武将协议均使用数值身份，不能把损坏身份作为有效成就进度来源。

预计只扩展已有heroProgressValidation的可选id/base_id非负安全整数检查，复用现行真实SQL/pending、保存守卫、历史观察和绑定前保护；不新增唯一性、配置存在性、归属或零值规则。缺失旧字段、零和未知合法数值ID、metadata及超容量旧名单保持。专项先做旧版对照，相关和必要完整回归、新原客户端/真正同库重启、旧大阵容与招募原玩法验收后交付；完成继续下一批。

正式95项专项旧版5通过/90失败，日志`achieve-hero-identity-state-baseline01.log`（1281.0686ms）。仅在现有可选字段循环加入id/base_id后，扩大`node --test --test-concurrency=1 tests/achieve*.test.ts tests/weaponEconomy.test.ts`2809通过/0失败/0跳过（49891.1605ms），日志`achieve-hero-identity-state-related01.log`；覆盖坏字段暖冷SQL/pending、保存/批事务、独立Repo、历史观察、绑定/顶号修复重试，以及旧缺字段/0/未知合法数值ID和903名单。原客户端及完整进行中，未预记通过。

业务7aa0219。`node tools/runOptimizationAcceptance.cjs --achieve-hero-identity-state`正常5/真正冷1通过，`achieve-hero-identity-state-native01.log`末尾NATIVE_OK，证据`achieve-hero-identity-state/optimization-1793762810950`。原101/401/5401鼠标按钮拒绝坏身份、397项安全预览、绑定/顶号拒绝、26秒后台/无关设置/12秒离线保持原文；修复后500元宝/50000铜钱/原战法令2准确一次，正常与真正同库重启保持。坏身份冷进场明确武将存档异常图已实看。

旧大阵容`node tools/runOptimizationAcceptance.cjs --legacy`正常3/真正冷1通过，`achieve-hero-identity-state-legacy-native01.log`末尾NATIVE_OK，证据`collaborator-fixes-audit/optimization-1793763617429`。旧893/770 VIP13单抽/十连、950扩955、矿物及免费/首奖标记、六类旧货架和魂石精确扣费/拒重保持，真实同库重启904武将/955容量及已买货架一致。两套浏览器串行，共享两核Idle；完整结果待补。

最终完整`node --test --test-concurrency=1 tests/*.test.ts`，`achieve-hero-identity-state-full01.log`8964通过/0失败/0跳过（711723.9835ms）。旧大名单真正冷货架和新来源冷拒绝截图已实看。原生与完整均对应7aa0219，运行时、测试在执行期间未修改；文档与套件配置随后整理，正式实例和时钟未改。

实施分支5ae3c13已推送，主线合并3f14143且src/tests/tools树一致；合并后同相关命令`achieve-hero-identity-state-merged01.log`2809通过/0失败/0跳过（78094.8938ms）。文档/资源999项0失败。下一步独立核对武将扩位存档、原五格费用、拒绝与持久事务；不把新候选计入本批。
