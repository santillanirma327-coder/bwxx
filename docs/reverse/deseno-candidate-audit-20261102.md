# 通用活动候选的进度与结算审查（2026-11-02）

主线基线56fbd80，来源ac98e01aa8152e1035ebaef96d22f143cb657e16。deseno.ts/activityList.ts仍未迁入生产注册。server/tools/auditDesenoCandidate.cjs在server目录执行，默认当前远端追踪分支，支持显式合法Git引用；隔离源码和报告记录精确来源及主线修订。

仅改本地依赖URL：deseno/activityList逐字快照，缺在main的swingGift依赖只提取同来源原始splitDepth0/parseRules两个纯函数；不替换主线共享业务。当前主线的TravelModule、QuickActivityModule和recordQuickBattle也直接用于对照，不用候选注释代替真实计数。

最终deseno-candidate-audit/audit-1793551276515，八份全新真实SQLite、七项问题及一项原有正确行为复现，deseno-candidate-audit.log/report.json保留。新连接读同一DB仅用于证明SQL结果，不称服务器进程冷恢复或原生玩法验收。

| 链路 | 实际结果 | 影响 |
|---|---|---|
| 30202实际主线派遣后19046 | 实际派遣成功、finish_time/hero_ids已保存；travel没有accepted字段，候选times仍0 | 候选宣称存在的累计接取来源并未接通；不能直接开放成永远未达成的入口 |
| 已有皇陵/礼包SQL的冷Player | 手动种入bestLayer12及giftBought41=2隔离缓存问题；未读缓存时均0，read后变12/2 | peek不会加载已保存数据，显示依赖进场顺序；此用例不是声称实际打完12层/买两份礼包 |
| 19024兑换查询 | dirty0→1，建deseno但未SQL保存 | 非纯查询，坏记录未保护 |
| 19025不存在商品 | res0，仍创建待保存默认deseno | 拒绝留下变更 |
| 19025合法商品100001 | 已回res1及奖励弹窗，SQL仍原材料/奖励/标记；第一条真实SQL写后故障，新的SQLite连接读出原值 | 消耗、奖励和标记成功早于提交 |
| 19030合法累充任务100001 | 已回res1及弹窗，SQL仍旧档；同样写后故障后读回原值 | 奖励和领取标记成功早于提交 |
| 坏JSON后19024 | 原始{broken经查询和flush变新档 | 已有不可读记录被当作缺失覆盖 |

已确认正确行为：候选实际TIER_PANEL_PROTO/TIER_CLAIM_PROTO已经移除19043/19045，不覆盖主线QuickActivityModule。调用实际recordQuickBattle事务后主线19043准确显示1。工具初版依据旧函数/注释误设“有两个重注册”的期望，真实Map给出空交集后已纠正；这项记为已兼容，不当作协作者缺陷或本批修复成果。

迁入前还需核实活动真实周期与模板选择、累计充值当日/活动期的口径、礼包展示的每周文案与现结算次数，以及皇陵bestLayer是否直接等于文案通关层数。候选期内进度缺源时，不把终身统计或最高层强行当新周期经济规则。保留候选源码及正确的速战排除处理，不整批迁入未验活动。

主线运行时未变化，继续沿用已验完整3448/0。下一批核对现有礼包抢购充值的SKU身份与真实发货是否一致，优先处理有原配置、原购买链路和实际SQL依据的问题。正式端口、库、时钟及备份未动，长时间稳定性继续暂缓。

发布：审查4a4c64f、合并fdabd4e；合并后audit-1793551388323再次七项复现及一项正确行为验证通过，deseno-candidate-audit-merged.log保留。无运行时变更，未冒称新的全量/原生验收；五入口及持续计划更新，文档资源636项0失败，协作者仍ac98e01。
