# 游历拒绝与坏存档边界（2026-11-02）

主线基线8f04c97，分支codex/travel-state-boundaries-20261102。此前游历已有扣费、奖励和进度事务；本批处理返回失败仍正常退出commitMutation、从而提交无关pending及事务内默认/每日修复的问题，没有把已有原子保存重新当作缺失功能。

包装层捕获本协议res0后抛内部TravelRejection，既有Player事务恢复真实缓存、角色列、脏标记并丢弃排队通知，再只发原失败内容。因此首次拒绝不建travel，缺事件、重复领奖、条件不够或费用不足也不顺带保存原待保存钱包/其他模块。真正成功仍沿用原有提交和回包顺序，未修改共享Player事务或通知服务。

travelState.ts在事务前分别检查实际依赖的SQL和缓存：所有30201..30205检查travel/wallet，派遣加hero，单领/刷新/全领加bag。已有但无法解析的行不等同缺失，null/数组根也拒绝；校验事件、seq、日期、免费次数、编号、资源、英雄基本字段和背包数量结构。不会归一化坏原记录或用健康缓存覆盖它。查询遇坏档返回原协议可编码空态，写入回失败，原始SQL和合法pending保持。

登录游历值上限校正另只验证钱包，防止坏持久记录被健康高额pending遮蔽后仍进行校正；合法23000→22000保持，也不因此建立travel。此保护仅说明本模块入口，不宣称所有其他登录模块均已完成坏钱包审查。

保留合法首次查询生成六事件、旧未补零日期和缺cond_ids修复、UTC+8每日免费刷新重置及时间回拨不重置、两次免费/一券/30元宝、配置派遣条件和时长/加速费用。原本待权威配置的奖励及稀有度本地值保持，未开放未核实的1401活动期或增加累计进度经济规则。

初始44项真实SQLite回归7过37失败；补登录三项原代码1过2失败。最终47项回跑精确8f04c97 travel.ts，8过39失败，仅重写本地file依赖URL，travel-state-boundaries-valid-baseline.log和同名目录保留。最终相关140/0、0跳过、21.416秒，travel-state-boundaries-focused-tests.log；完整3448/0、0跳过、78.316秒，travel-state-boundaries-release-full-tests.log。两生产TS文件ES2023/NodeNext/noEmit定向语义检查0诊断，没有声称整个仓库类型检查通过。

新增--travel-state严格使用20140/20141及travel-state-boundaries目录，以实际IPC停服同库重启验证；不覆盖原travelBrowserAcceptance.cjs，不改正式端口、库、时钟或备份。长期稳定性继续暂缓。

最终原生正常7/实际冷4通过，travel-state-boundaries-native.log输出NATIVE_OK。证据根server/data/runtime-verification，目录travel-state-boundaries/optimization-1793550951190，正常travel-state-boundary-browser-1793550952274、冷travel-state-boundary-browser-1793550973630。实际鼠标点事件/一键队伍/派遣保存3名武将、2000游历和六小时；四次刷新按两免费、一券、30元宝结算且派遣保持；可见加速按钮再扣40元宝，仅完成不领奖；原一键领取取得15000武将经验、百年杜康3及进阶丹15，生成六事件且完成ID归档。重复单领/空全领及不存在派遣均拒绝。冷库travel/hero/bag/wallet逐字段相等，实际余额为930、游历20000、券0，六事件恢复。

坏JSON和null两个独立角色两轮实际登录、查询及四种写入拒绝，精确原始travel行/updated_at和hero/bag/wallet保持。正常/冷JS、资源及原生分发错误均0，双端口释放。六张最终截图已实看，原加速后领取按钮、奖励三张真实图标和冷恢复930元宝/20000游历/券0正确。

工具首轮因原“有史诗以上任务，是否继续刷新”确认框未点击而Missing30204；现走原刷新组及真实确认按钮。另曾在弹窗动画结束前截到空白，已等待实际itemDataGroup/itemList三条及三条可见后截图；滚动也限制在原viewport实际范围，避免工具直接设scrollV越界产生空白。早期轮不作为最终截图验收，未修改客户端或生产奖励来适配工具。

发布：业务5a2d7ac、合并d5da75a；工作分支已推送。合并相关140/0、21.312秒，travel-state-boundaries-merged-tests.log；五入口及持续计划更新，文档资源630项0失败。提交/合并前fetch协作者仍ac98e01，推送后核对远端。
