# 成就背包神兵等级来源保护（2026-11-04）

负责人Codex，基线45f4d1c，分支`codex/achieve-weapon-level-state-20261104`。正式实例、玩家数据、系统/游戏时钟和既有备份不改；测试/验收共享affinity3/Idle，浏览器串行。

## 复现与实施范围

前批及本批四份SQLite探针都确认：背包神兵实例lev为字符串或负数时，暖/冷2901仍能领取历史达标奖励；暖缓存还会覆盖坏原文。重新执行`node data/runtime-verification/achieve-weapon-level-state-probe.mjs`，日志`achieve-weapon-level-state-preflight02.log`，证据`achieve-weapon-level-state-probe/probe-1793757395896`。原客户端与weapon模块均按背包实例读等级，缺失lev时回退exattr.type2；不应接受隐式数值转换遮蔽坏记录。

预计修改独立神兵实例等级校验、共享经济bag校验、成就刷新/预览及角色绑定前检查，补专项与原生工具。只按原item_data分组11识别神兵；存在的lev和强化词条type2数值要求非负安全整数，校验存在exattr容器/元素，保留缺失旧字段、零、未知数值等级、非神兵与未知道具字段和metadata。不新增配置等级上限、词条与lev一致性、重复词条、装备归属等规则。

保存守卫须在后续共享经济校验重新注册后仍有效，不能覆盖已损坏的SQL，也不能把坏pending当成合法修复。验收要求：暖冷SQL/pending、查询不建默认、拒绝完整回滚、绑定/顶号前拒绝、后台/跨域保存保护、修复后整奖精确一次；相关/必要完整、新来源原客户端与实际同库重启及原六神兵玩法回归通过后交付。Codex持续目标active，完成本批继续下一项。

## 对照及初步验证

132项正式专项，旧版6通过/126失败（2180.9336ms），日志`achieve-weapon-level-state-baseline02.log`。首稿baseline01的其他物品夹具误用了原奖励万能神兵，领取后合法合堆造成1项额外失败；正式版改为未参与奖励的原招募材料1000120，验证规则未变。补实现后专项132/0（1760.7497ms）；随后补6组绑定拒绝后原协议修复重试断言。

`node --test --test-concurrency=1 tests/achieve*.test.ts tests/weaponEconomy.test.ts tests/welfare*.test.ts tests/economyBackgroundState.test.ts tests/recharge*.test.ts tests/mail*.test.ts tests/consumable*.test.ts tests/giftSelection*.test.ts`，扩大4003通过/0失败/0跳过（63171.53ms），日志`achieve-weapon-level-state-related01.log`。独立保存回调只保留原配置及模块key，不捕获玩家/会话；共享经济每次重新注册仍组合相同神兵校验。完整和原生结果待补。

业务8ecd0dc。`node tools/runOptimizationAcceptance.cjs --achieve-weapon-level-state`正常5/真正冷1通过，日志`achieve-weapon-level-state-native01.log`末尾NATIVE_OK，证据`achieve-weapon-level-state/optimization-1793759485731`。原101/2901/5401鼠标按钮拒绝坏神兵等级，397项安全预览、绑定/顶号拒绝、26秒后台/无关设置和12秒离线保留原文；修复后原三奖精确一次且真正冷保持。坏档冷进场明确显示背包存档异常，修复后重入正常；原2901完整两图标/名称/10万铜钱及冷拒绝图已实看。原六神兵玩法及完整回归进行中。

最终完整`node --test --test-concurrency=1 tests/*.test.ts`，`achieve-weapon-level-state-full01.log`8869通过/0失败/0跳过（543120.4069ms）。原六神兵`node tools/runOptimizationAcceptance.cjs --weapon-team-gameplay`正常2/真正冷2通过，日志`achieve-weapon-level-state-gameplay-native01.log`末尾NATIVE_OK，证据`weapon-team-gameplay/optimization-1793759702692`；原强化/历史成就/整奖/冷后再强化和材料不足整笔拒绝保持。文档/资源989项0失败。验证共用两逻辑核心Idle预算、浏览器串行；正式实例、系统/游戏时钟及备份未改。

实施分支a4fc725已发布，主线合并a04f6b7，src/tests/tools树与分支一致；合并后同扩大命令`achieve-weapon-level-state-merged01.log`4003通过/0失败/0跳过（77316.5419ms）。入口文档补齐后文档/资源992项0失败。下一候选独立核对武将id/base_id的存档类型，先复现再界定兼容边界，不改变本批已验范围。
