# 成就武将神兵槽位来源保护（2026-11-04）

负责人Codex，基线536693a，分支`codex/achieve-hero-weapon-state-20261104`。正式实例、玩家数据、系统/游戏时钟及既有备份不改；共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现与范围

四份SQLite `achieve-hero-weapon-state-probe/probe-1793745797926`确认hero.weapon_list中字符串id或位置2暖冷仍能领取历史已达标2901，实际发100000铜钱和1000150万能神兵1个，状态2且坏原文保持；日志`achieve-hero-weapon-state-preflight01.log`。原weapon模块已明确每个武将只有pos1神兵位，背包实例为实际强化等级来源。

最小增加可选weapon_list数组、元素对象、数字pos1及非负安全整数id/base_id校验，复用现有hero实际SQL/pending读取、保存守卫和默认/历史/绑定前检查；不新增装备归属、专属配置、列表长度、重复关系和等级限制，缺失旧字段、空列表、零/未知合法数值ID与metadata保留。神兵等级仍按原背包实例计算，不以hero冗余lev替代。

## 对照和进度

152草案旧版4通过/148失败（5098.1658ms）；正式文件152旧版4通过/148失败（2423.0932ms），日志`achieve-hero-weapon-state-baseline02.log`。补6项绑定/顶号后最终158在相同源码/配置镜像仅换回基线heroProgressValidation对照为4通过/154失败（6109.9452ms），日志`achieve-hero-weapon-state-baseline03.log`。

业务`ec9e872`。首扩大`achieve-hero-weapon-state-focused01.log`3246/0（129797.6341ms），含初152专项；补6登录和整奖断言后专项/原神兵/登录`achieve-hero-weapon-state-focused02.log`213/0（10556.1555ms）。完整`achieve-hero-weapon-state-full01.log`8737/0，488073.73ms。

新来源首轮正常阶段通过，真正冷阶段因快照含undefined的缺失heroAttic被JSON省略而比较失败，不计最终通过；快照仅将缺失模块规范为null，不给玩家建默认，已重跑。原神兵新工具用隔离20860/20861与新数据库，真实鼠标保存主阵容、强化第六件4到5和提交2901，正常重入之后真正停服同库再启，再实际使用原奖万能神兵和28000铜钱升到6、校验72000余额和无材料整笔拒绝；结果随后补记。

新来源`achieve-hero-weapon-state-native02.log`正常5项/真正同库重启1项通过，末尾NATIVE_OK；证据`achieve-hero-weapon-state/optimization-1793746803500`。坏神兵源在原101/2901/5401鼠标按钮、完整397项预览、角色绑定/顶号前拒绝，26秒后台/无关设置、12秒离线保留原文；修复后整奖精确一次，真正冷恢复原武将、材料、历史与领取状态。已实看2901原弹窗百变神兵与10万铜钱图标/名称/完整数量。

原玩法首轮`achieve-hero-weapon-state-gameplay-native01.log`未收到20022：实际失败图为自动推关胜利弹窗遮挡，server.log确认推关新增2000铜钱，因此不计通过。隔离夹具改用原有已通关主线状态cur_id602/passCount601，避免自动战斗干扰，并在原鼠标点击前等待面板动画、检查点击坐标；未改业务和时钟，重新运行。

## 本聊天接续与原玩法闭环

2026-11-04接续ec9e872及已有工具改动。进场改按10006成功和角色/六武将数据齐备等待，通关夹具不再等待待挑战关卡ID。原03失败图确认后加载的武将主界面遮住强化弹窗；现先等待heroMainUi可见与动画，再打开强化弹窗，点击前验证舞台命中对象确实在目标控件内。05另暴露成就列表重复设置scrollV导致虚拟控件回收，改为使用已有来源工具的单次定位、渲染等待流程。04冷阶段在升级后重入时只有201～206战力成就进度由188385更新为188691；这是登录按实际战力合法刷新，现用computeFightCapacity及type2原配置计算精确预期，其他存档字段仍逐项深比较。04/05未计最终通过。

最终命令`node tools/runOptimizationAcceptance.cjs --weapon-team-gameplay`，共享affinity3/Idle、浏览器串行。`achieve-hero-weapon-state-gameplay-native06.log`正常2项/真正停服同库重启2项通过，末尾NATIVE_OK，页面/资源错误均0；证据`weapon-team-gameplay/optimization-1793756443518`。六名实际主编队武将、五件5级和一件4级，鼠标保存阵容保持未完成；鼠标强化花12000铜钱触发2901，实际领取完整100000铜钱和万能神兵1。正常重入和真正冷恢复保持六件实例、主编队、原奖及领取状态，重复/未达标领取拒绝；冷后实际用奖励和28000铜钱强化第六件至6级、词条同步，余额72000/万能神兵0，材料不足重试不扣费。原2901整奖两图标及数量、冷后6级/下级消耗/余额截图已实看。

Codex持续目标active，既有bwxx半小时续跑已迁入本聊天；计划见持续开发文档顶部。下一来源候选为背包神兵实例的lev/强化词条，已有四份SQLite暖冷字符串/负等级领奖探针，待独立审查后决定最小约束，不混入本批业务。

旧好友来源命令`node tools/runOptimizationAcceptance.cjs --achieve-friend-state`，`achieve-hero-weapon-state-friend-native01.log`正常6/真正冷1通过，末尾NATIVE_OK，证据`achieve-friend-state/optimization-1793756501662`；三原按钮拒绝坏共享源、397项安全预览、后台/离线原文保持、修复后500元宝和110000铜钱精确一次及真正冷均通过。最终相关命令`node --test --test-concurrency=1 tests/achieve*.test.ts tests/weaponEconomy.test.ts`，`achieve-hero-weapon-state-final-related01.log`2582通过/0失败/0跳过（81019.5786ms）。本聊天仅修改验收工具和文档，运行时仍为ec9e872，完整8737结果沿用且不重复冒称新增全量。

实施分支890f230已推送，主线合并5479b4c，src/tests/tools树与分支一致。合并后同相关命令`achieve-hero-weapon-state-merged01.log`2582通过/0失败/0跳过（46456.5624ms），文档/资源984项0失败；旧好友真正冷修复后精确领取截图已实看。正式实例和时钟未改。
