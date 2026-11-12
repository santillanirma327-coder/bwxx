# 七日目标重建（2026-11-12，WIP）

负责人Codex；分支 `codex/seven-goal-20261112`，起点为已发布主线 `9d63f988`。沿用持续目标，补齐8827已有内容并逐步达到相近可玩性。当前工作分支已接默认309xx，正在全量及原生验收；主线尚未发布七日目标。下文保留各批原始状态。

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

## 来源、实时界面、恢复及默认链第三批

Player紧凑指纹扩展到hero/dungeon/hangup/treasure/travel/recharge，仅消费者显式启用守卫；真实SQL即使是合法新内容也不能被旧热缓存当作当前依据。查询/领奖同时检查SQL与合法pending；hero完整语义及游历事件唯一/互斥历史保留到后续写入validator，不捕获会话。武将获得/训练和材料消耗/重生、神兵真实背包强化/分解前保留已观察峰值。招募/擂台/军团副本/寻宝/充值/征战/普通塔/荆州的成功结算同步目标真实值，提交后合并推原面板。到期后的真实成功行为只保存关闭观察，不增加活动次数。

再次追原SeTgtUi发现30901只替换控制器模型，不重绘当前任务列表，因此在完整30901后补安全30903：仅当前已开放、前置已领且自身未领的正进度任务。已领、未来、链锁任务都不推30903，避免原端直接按progress把它们重置成可领。连续领奖无需切走页签才能更新下一个按钮；原生验收将专门检查这一点。

本批新增合法较新SQL拒绝、资源/堆叠/实例上限与精确临界、旧候选已领/礼包/宝箱实际处理器迁移、真实武将升级/重生与神兵强化部分SQL回滚等。相关326通过/0失败/0跳过，45854.0071ms，`seven-goal-20261112-live-boundaries-first.log`；全部沿用affinity3/Idle。

`node tools/sevenGoalRecoveryProbe.ts` 实际十个独立Node进程顺序打开同一隔离SQLite，`seven-goal-recovery-UE9Kqx/report.json`、`seven-goal-20261112-recovery-first.log`，通过。明确预置的是原角色等级/征战70/普通塔50历史，未预置目标已领；20任务领取、首宝箱、免费/150元宝礼包均实际处理器完成，分别在receipt写后注入失败、独立重试、冷读拒重、到期和再进程回拨验证。独立按原描述符汇总最终10350元宝/1140000铜钱及六类道具一致，登录只保留1/7，不冒称十进程期间真实在线七天或完成历史70关。

默认链三项基线0通过/3失败，869.2319ms（`seven-goal-20261112-activation-baseline.log`）；接入createModules后，默认唯一处理器、新号免费礼包、真实十连战将→第2日task23→冷拒重3项和旧段位默认链5项共8通过/0失败，1929.4266ms（`seven-goal-20261112-activation-first.log`）。当前全量运行 `seven-goal-20261112-default-full-first.log`；默认主入口原生启动器只断言模块/协议和隔离环境，不临时注入玩法。暖/实际停服冷验及到期回拨验收继续，尚不合main。

## 原生暖冷及荆州迁移修正

首轮原生 `seven-goal-native/optimization-1794449695936/seven-goal-browser-1794449698661` 新号实际领奖通过，历史角色登录失败；日志 `seven-goal-20261112-native-first.log` 保留。原因是验收夹具只设置了部分hangup/dungeon字段，导致全默认模块读取reward_ids/buyCount等失败；改用原getHangup/getDungeonSave构造器再加历史，未修改正式角色存档。后续夹具保留默认选中首章，仅预置累计征战历史，减少与目标无关的场景加载依赖。

第二轮 `seven-goal-native/optimization-1794449972611` 原生暖3组/真正停服同库冷2组通过，暖 `seven-goal-browser-1794449975388`、冷 `seven-goal-browser-1794450090238`，日志 `seven-goal-20261112-native-second.log`；脚本/原客户端/实际资源错误均0，媒体取消0。实看新号10100元宝/当日任务及免费礼包已领取，历史角色21任务/首宝箱/战将10/10已领、下一档10/20前往，真实十连新10武将和15人总数冷保留。历史主线70/普通塔50及原有武将是明确隔离夹具，目标任务/礼包/宝箱未预设已领，均由实际鼠标和默认处理器产生。

默认链补测发现旧getDungeonSave在没有trial时从普通塔his迁移其已显示基线：单独查询服务读独立trial正确，但默认网关先调用迁移，仍会把普通塔50间接满足荆州10。基线4项3通过/1失败，972.725ms，`seven-goal-20261112-legacy-trial-baseline.log`。保留原可见基线及其他玩法口径，给这类新迁移增加verifiedBest=0；只由真实荆州胜利推进，跨日重置保留，七日目标取此证据。已经具有独立trial且无新迁移标记的旧存档沿用原权威best；过往无法识别的迁移来源不声称已追溯修复。

修正后300相关299通过/1失败，78207.9624ms，是正向试验请求了当前波未提供的buff10001；保留 `seven-goal-20261112-legacy-trial-fixed.log` 和诊断日志。改用原兼容合法无增益buff0后默认链5/0，15623.8063ms（`seven-goal-20261112-legacy-trial-retry.log`）；真实荆州从迁移40起点打赢一波、receipt部分SQL故障回滚、成功重试、冷/次日仍保留真实层数均验证。再补迁移标记语义及损坏值后，最终相关187/0/0跳过，14999.1702ms，`seven-goal-20261112-legacy-trial-final-related.log`。

全量首轮启动期间补充了上述迁移修正，因此仅作为过程回归；源码冻结提交后重跑最终完整回归，再做显式到期/回拨三进程原生验收。原生启动器始终只改隔离World测试时钟，系统时钟保持。注册审计现89模块/637处理器/0重复，静态候选142（减少4，不等同142项真实玩法缺口）。

过程全量最终14916/0/0跳过，854456.7279ms，`seven-goal-20261112-default-full-first.log`；源码冻结e7e414c4后的全量 `seven-goal-20261112-final-full.log` 在5547项处主动终止以修正原生新发现，不计完整通过。

e7e414c4三进程原生首轮 `seven-goal-native/optimization-1794450339613` 暖3及到期冷1通过，回拨第三进程未通过（`seven-goal-browser-1794450446829`、`seven-goal-20261112-native-clock-final.log`）。SQL已保存关闭观察且新礼包会拒绝，但原回包以 `min(end,world.now())` 表达已关，客户端校时可能仍落后一秒，短暂视为活动未结束。已改成明确 `end_time=0`，直接匹配原端入口删除分支；不是重新计算期限或清权益。协议两项精确0基线0/2（600.0629ms，`seven-goal-20261112-closed-wire-baseline.log`）→修正后的七日目标全121/0（12152.7263ms，`seven-goal-20261112-closed-wire-fixed.log`）。重新冻结后完整回归和三进程原生继续待最终完成，所有失败/中止日志保留。

冻结 `e6286472`（src `e52b4bae3420311ea3e1c37718fb74851fdc515b`）独立十进程重跑 `seven-goal-recovery-m4co2g/report.json` 通过，最终经济与前轮一致。三进程原生 `seven-goal-native/optimization-1794450639333` 暖3/到期冷1/回拨1通过，三个报告各类错误及媒体取消均0；原关闭截图只保留主UI叠层、未显主城背景，因此补验收脚本显式打开原主城后再次整套复验，运行源码保持。

主城图最终轮 `seven-goal-native/optimization-1794450888354` 暖3/到期冷1/回拨1通过，暖 `seven-goal-browser-1794450891365`、到期 `1794451006773`、回拨 `1794451026782`，`seven-goal-20261112-native-clock-city.log`；每份脚本/原客户端/实际资源错误及媒体取消均0。实看回拨后的正常主城、两个角色原七日目标入口移除、原10100/10250元宝和历史118万铜钱保持，原“七天登录”独立入口仍在，未混淆两个活动。新号/历史角色都收到明确end_time0，未买的原礼包被拒，数据库与实得奖励一致。最终全量当前 `seven-goal-20261112-final-full-v2.log`，runtime/test源均冻结，待实际结束补完整数字。

最终人工复核补“第8日补领后回拨第7日漏登”边界：原onEnter将实际自然日与已封顶的window.day=7比较，错误补记漏登7。基线1项0/1，694.6039ms（`seven-goal-20261112-login-day-eight-baseline.log`）；改比未封顶的observed自然日，原七日122/0、再补第2至9日对所有更早日期的冷回拨/正常向前登录矩阵后130/0，12921.859ms（`seven-goal-20261112-calendar-final.log`）。原全量v2在执行期间补了这一改动，结束14922/0/0跳过、888957.5913ms，记录为过程全量，下一轮按最终冻结源码完整执行。

恢复工具增加漏登角色与“第8日真实onEnter→下一独立进程回拨第7日→登录/领奖拒绝”两阶段，最终12个独立进程通过，`seven-goal-recovery-3lKLjX/report.json`、`seven-goal-20261112-calendar-process-final.log`。原20任务/首箱/两礼包经济10350元宝/1140000铜钱保持，漏登角色logins始终空且observed固定在第8日；没有用另一角色的拒绝回包代替该角色验证。

最终冻结ddae8c8d源码树e497ba358a4c53bdf775eb83420520faf4fac47a、测试树a6ac297ad478aeeca5310df587aaa13477f2c925，完整回归14930/0/0跳过，794384.1101ms，`seven-goal-20261112-final-full-v3.log`。同实现最终三进程原生 `seven-goal-native/optimization-1794451738883` 暖3/到期冷1/回拨1通过，`seven-goal-browser-1794451742482`、`1794451829732`、`1794451855066`，各类错误与媒体取消0；关键暖领取及回拨主城图已核。接续[交付核对](seven-goal-release-20261112.md)完成主线合并、合并后回归和共享文档发布，持续目标不停止。

已合主线5b78e107，src/test/tools树与业务分支一致，合并后340/0/0跳过，18121.3322ms，`seven-goal-20261112-merged.log`。工作记录中的WIP/待办段落按当时状态保留，以[整批交付](seven-goal-release-20261112.md)为当前状态；继续录像馆候选的真实来源与原生播放，不结束整体持续目标。
