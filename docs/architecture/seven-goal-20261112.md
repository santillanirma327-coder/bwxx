# 七日目标重建（2026-11-12，WIP）

负责人Codex；分支 `codex/seven-goal-20261112`，起点为已发布主线 `9d63f988`。沿用持续目标，补齐8827已有内容并逐步达到相近可玩性；本批尚未注册默认309xx。

最新协作者 `b8e4b1da` 在当前依赖下的复核仍为14份独立SQLite、11项问题/2项正确行为/3项规则配置观察，`seven-goal-candidate-audit/audit-1794411718385/report.json`，日志 `codex-plan-20261111-next-seven-goal-audit.log`。重点是查询/拒绝建档、坏SQL覆盖、三类奖励先成功后保存、冷读取丢进度及普通塔误满足荆州任务。

原客户端与配置确认：7页/98任务/20种task_type、21礼包、4档宝箱20/50/70/100；任务状态0未达成/1可领/2已领，宝箱已领按列表下标展示，必须保持已领前缀。领取任务计入finish_num；30902/03只推不收，不能推30903覆盖已领取状态。原98任务少于第4档100门槛，本批保留原表，不虚构两项任务或改成98。

期限采用明确本地政策：一次性注册活动，按上海自然日解锁第1至7页，第8天只保留补领窗口，第9天零点关闭；不滚动重开、不清旧已领或购买历史。原客户端只提供7页和end_time，仓库Python参考有8天期限但不足以证明原服完整日界；本政策不冒称原服一致。世界回拨不回退已观察的解锁日或重新赠送权益，未来注册时间或损坏来源明确拒绝。

来源核对必须按真实入口：type59虽然文案写“单骑救主”，原AcvConst为maze2，前往MzCtrl/202xx秘境；不能借用ActBs的分数或挑战次数。type21读独立荆州trial.best，type20读普通塔合法通关；武将等级/星级与神兵来源沿用现有真实SQL/pending守卫。累计无法反推的次数只接真实成功事务，不从当前武将数量、花费或假默认值猜历史。

执行次序：配置/期限纯契约→存档及来源保护→真实进度与成功计数钩子→查询/三类原子结算→单测、实际SQL部分失败和独立进程恢复→原生鼠标/真实停服冷验→完整回归/默认注册及发布。常规问题自主处理，正式实例、玩家库及系统时钟保持。

## 配置与期限第一批

新增 `sevenGoalRules.ts`，完整核对7页/98任务/21礼包/4宝箱的归属、任务链/循环、原20种任务类型、完整奖励描述符、原每日首个免费礼包及其余付费价格、真实道具配置和原100档门槛；返回独立投影。期限固定为注册日上海午夜起8个自然日，前7日解锁，第8日补领，超期查询不滚动续期，未来或损坏注册时间拒绝。

首轮35项33通过/2失败是原星级任务96..98的trigger_type实际为 `121;123` 复合值，不是单个数值；正向原配置未通过前不将其余负向断言当作完整验收。修正为明确复合触发器列表，补非法/重复触发器后37通过/0失败，425.0667ms，`node --test --test-reporter=tap tests/sevenGoalRules.test.ts`，日志 `seven-goal-20261112-rules-fixed.log`；首轮失败保留 `seven-goal-20261112-rules-first.log`。

当前仅为未注册的纯契约，未声称查询、真实进度、礼包或领奖已实现；下一段完成自身SQL/pending来源、历史和迁移保护，再接真实成功事件。

## 存档及来源第一批

新增 `sevenGoalState.ts`：独立投影默认/迁移，不因查询建立SQL或提交无关pending；新档绑定角色/赛区/原注册时间和固定期限，已领取、购买、宝箱前缀、观察时间/登录日及成功计数不可回退。旧候选合法已领与购买保留，保存完整迁移审计；未领的旧进度全部从真实来源重新计算，避免普通塔旧错误满足荆州。未知任务/礼包、坏类型/JSON和身份/期限串改拒绝，不覆盖原文。合法pending及其迁移保留。

Player增加紧凑来源指纹及构造时validator，后台/全新Repo保存同样保护；LoginModule在绑定角色和关闭旧会话前检查实际SQL/pending。新增warm/cold/pending × 10006/10007六项实际处理器检查，损坏时保留旧所有者，修复原值后正常重试。

首批规则+状态61/0；加登录和Player/旧段位/福利后台相关后187/0。复核原R30901的礼包余量字段为signed16，再补32767严格编码/32768配置拒绝，最终相关188通过/0失败/0跳过，8873.8437ms；命令 `node --test --test-reporter=tap tests/sevenGoalRules.test.ts tests/sevenGoalState.test.ts tests/player*.test.ts tests/duanProtocol.test.ts tests/duanState.test.ts tests/duanActivation.test.ts tests/welfareBackgroundState.test.ts`，`seven-goal-20261112-state-related-final.log`。

部分SQL写后注入故障验证了状态/钱包同事务回滚与原有pending保留；这些是隔离预置存档的来源/事务检查，不冒称实际完成任务或原生玩法。当前仍未默认注册309xx，真实进度钩子、查询与三类奖励事务、独立进程/原生冷恢复和最终完整回归继续待完成。

## 真实来源、成功事件与协议第二批

新增 `sevenGoalProgress.ts`，20种任务从实际SQL/pending读取；普通塔与荆州独立，寻宝读当前真实 `accDraw` 而非旧候选 `drawCount`，合成不再用持有五星数量替代。未知旧累计不猜历史。原客户端HeroFuseCtrl确认铜雀台发20006，ETCtrl/EmbattleConst确认荆州派将发14021 type=1；战将招募、铜雀台5/6星合成、军团祭祀、紫色以上游历领奖/刷新、荆州派将及秘境最终完成都接在原成功事务内。秘境战斗待选遗物时尚未计完成，选完只计一次；战败退出不计。武将真实获得、训练及消耗/重生前保存已观察的达标数量峰值，避免之后材料消耗抹去已达成进度。

新增未默认装配的 `SevenGoalModule`，只收原30901/04/05/06；30901完整7页严格编码且无建档/无关pending提交。真实onEnter只记当日登录，不补造漏登日或第8日登录任务；任务必须开放、达标且前置已领，finish_num只计已领。宝箱保持前缀和原20/50/70/100门槛；礼包按原奖励、价格、限额。三类领取/购买都在SQL提交后推成功/奖励；资源、实例与数量上限共享实际经济来源守卫。回拨保留已持久观察，另用无SQL的进程内弱引用观察防止查询已关后同进程重开。

首轮进度11项10通过/1失败是测试误用item表不存在的base_id字段，改读真实表key后11/0，380.6484ms（`seven-goal-20261112-progress-first.log`、`seven-goal-20261112-progress-second.log`）。真实处理器+部分SQL失败钩子相关171/0，17335.154ms，`seven-goal-20261112-hooks-first.log`。协议首轮100项98/2，两项是故障注入测试先经正常Repo写非法hero/dungeon空对象被已有validator提前拒绝，已改为合法源热加载后直接破坏SQL。最终本批相关192通过/0失败/0跳过，17894.1013ms，`seven-goal-20261112-protocol-second.log`；命令为 `node --test --test-reporter=tap tests/sevenGoal*.test.ts tests/recruitEconomy.test.ts tests/heroEconomy.test.ts tests/guildFeteAtomic.test.ts tests/help.test.ts tests/travelEconomy.test.ts tests/maze.test.ts`。

以上仍不是完整发布验收：尚需覆盖更多有效/损坏来源与经济边界、持久独立进程恢复及原生界面真实鼠标和停服冷验，随后完整回归、默认装配、主线发布。当前不据此宣称七日目标已默认可用。
