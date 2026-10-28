# 挂机阶段横幅奖励的独立迁入审查

2026-10-28，负责人Codex，codex/hangup-stage-award-audit-20261028，起点65c4131。以cherry-pick -x保留来源79d71f9的作者/原提交引用，迁入94f5190仅含hangup14109，不引入其余107条未审协议；当前597处理器。

真实原HangupCtrl.getCurExtAdw在无章节待激活时从当前待挑战cur_id减1；已通关数必须达到stage_id。迁入使用cur_id>=stage_id，允许提前一关。真实bossAwardData共80行，show_sign=1十一行按stage顺序20/40/60/85/120/130/145/155/165/175/185；原提交“覆盖1~600”说明不准确。

原HangupModel.getAllBossAwards仅将连续配置1..75的reward加入普通列表；getExtAdwData独立筛show_sign横幅，rv14109更新his_ext_id。额外101..105只有reward_2，不在普通连续列表。原主线14104曾把reward和reward_2一起发，直接接入迁入同样双发的新14109会重复。现普通14104仅reward，横幅14109仅reward_2；两条路径都要求已通关。额外85等无普通reward不能通过14104伪造领取。

兼容旧实发：ext_legacy_ids首次成功普通/横幅事务开始时冻结旧reward_ids中show_sign阶段，空数组代表已升级；查询不初始化此字段。横幅从his_ext_id及连续已付旧奖金计算显示档位，跳过旧领取，稀疏旧40不会阻止尚缺20，但领20后越过已付40。新普通领取先冻结旧集合再追加自己的reward_ids，因此不误把新普通奖励当成奖金已发。旧原领取不收回、不补发、不重发；未设计新周期/免费规则。

两条领取预检使用previewPlayer，拒绝不污染默认/待保存；完整配置/实际item/整数/正数/绑定/整批uint32余额和新背包id边界先校验。奖励、历史兼容标记和真实his_ext_id与pending同commitMutation保存；SQL写后失败回滚且无成功/奖励/角色推送，重试一次。成功后才推横幅档位/奖励及原14101，原生下一档按真实存档恢复。

新16项原迁入起点0通过/16失败（baseline.log），修正后专项加原挂机共27/0（fix02.log）。初次局部替换脚本匹配旧注释失败导致重复尾段/语法错误，fix01.log保留；已精确定位删除重复段并复验，无借测试放宽业务断言。完整2631/0/0跳过65.00秒（full01.log）。原生正常/真实停服同库冷恢复待完成，当前分支未合main。

隔离29780/29781、server/data/runtime-verification/hangup-stage-award-audit/game01.db/client01，原生工具server/tools/hangupStageBrowserAcceptance.cjs。正式9000/9001、正式库与GM时钟不操作。

补充四项查询旧标记纯读、全部旧奖金拒绝不保存、普通首次拒绝不留默认、异常持久标记拒绝，现专项20/0，相关63/0（related02.log）。正常首game01/1793200276655真实通关/横幅成功，但普通20按钮仍在裁剪区，未发14104；保留数据库及failure.png，不重置或冒称已完成。补原鼠标拖动滚动，独立game02/client02最终1793200421474两项通过：真实赢20到21、横幅十券且无两装备、普通20鼠标另两装备各1/券仍10；旧档reward_ids20及旧十券跳过20、40横幅只加十券至20，ext_legacy_ids=[20]，下一60。查询/下一未达标/普通重放全部主表和模块SQL保持、错误与失败资源0。正常图已实看；普通领取后刷新滚动归顶，冷验收再定位末尾已领20行确认章。自有15672（23:10:58，game01）和13120（23:13:16，game02）均核进程/双端口/专库后退役，同game02真实重启后冷验收中。

最终同game02真实冷1793200586244两项通过，原下一横幅精确20/40与40/60，十券/二十券及已领his20/40、ext_legacy_ids正确恢复；原普通20行移至列表末尾，工具仅滚动原viewport到末端并断言gainImage可见，实看绿色已领取章及两件装备。重复查询/下一未达标/普通重放全SQL保持，错误0。冷13508（23:15:43）核命令/双端口/冷日志同game02归属后退役。

复现命令（server目录）：`node --test tests/hangupStageAward.test.ts tests/hangupEconomy.test.ts tests/quickActivity.test.ts tests/incomingDshAudit.test.ts`，全套`node --test tests/*.test.ts`；原生`node tools/hangupStageBrowserAcceptance.cjs`，成功后真正停止并重启相同DB再`--cold`。HTTP_PORT=29780、WS_PORT=29781、BROWSER_ORIGIN=http://127.0.0.1:29780、DB_FILE=data/runtime-verification/hangup-stage-award-audit/game02.db、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/hangup-stage-award-audit/client02、ACCEPTANCE_OUTPUT=data/runtime-verification/hangup-stage-award-audit、WORLD_LEVEL=108；先相同环境prepareAcceptanceClient.mjs --offline，启动后不带offline验证HTTP资产。不能对已领奖库重新跑普通流程，也不能将普通重登当冷证据。原始截图/日志/账号/数据库留本机。

最终含补充四项的完整2635/0/0跳过72.42秒（full02.log），专项20/0、相关63/0。业务代码自fix02后未变，原生正常/真实冷两轮使用同一最终实现。

发布：30750f2合入883c3ac，合并后相关63/0。来源只迁入14109，注册597/无重复；其余协作者13模块107协议仍待独立审查。
