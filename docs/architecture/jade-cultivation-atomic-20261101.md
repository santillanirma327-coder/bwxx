# 玉石六种培养原子保存（2026-11-01）

基线main 2188503，分支codex/jade-cultivation-atomic-20261101。独立SQLite已复现20073返回失败却1000→800元宝，随后flush保存扣费；jade-cultivation-current-probe.json/.log保留原证据。21项培养初始基线全部失败（jade-cultivation-atomic-baseline.log），另3项背包/钱包通知基线全部失败（jade-cultivation-notifications-baseline.log）。没有以未保存的缓存断言作为成功依据。

补齐原客户端EquipAttrType.ysAttr1..5=20..24和候选25..29，消除NaN/null词条和已扣费却找不到属性的问题。原有配置换算原样提取jadeRules.ts并保留jade.ts旧导出；实际配置生命玉石400020x、生命粉尘4000902、属性池按type区分，未根据错误ID模式推导。经验折算10:1、现有等概率池、最高星级/提炼上限和替换后保留候选规则保持，不新增满星才升阶限制。

20054/20070/20071/20072/20073/20074先在previewPlayer独立副本上校验和计算；拒绝只回失败，不改真实缓存、不建默认档、不flush原pending。成功再用Player.commitMutation一次安装必要hero/bag/wallet和原pending。提交前构建R17000/R20002/R12011快照，afterCommit按快照→成功回包发送，背包/钱包通知、系统同步、排名失效和日志也仅在保存后触发。原穿脱交换复用相同快照队列。

共享notifyBagChange/notifyWalletChange遵循Player.afterCommit：真实事务内延后、回滚丢弃；previewPlayer不通知全局订阅者；非事务仍同步。防止材料模拟或失败把临时玩家投进全局同步队列。三项专门回归直接监听实际全局订阅，验证失败无事件、成功监听时SQL已落盘、普通调用时序不变；未改全局SystemSync实现。

整批材料必须为唯一合法实例、正整数且不超过库存；未知或错误类型混入、重复ID、零/小数数量不再忽略或夹取。强化/提炼需求逐级有配置才接受。升阶验证单颗同类型至尊成本、真正目标、材料培养和返还经验、粉尘及安全allocator；培养过的堆叠拒绝，返还新ID不覆盖已有装备。洗炼必须有实际正元宝成本和生效属性，不允许缺配置免费洗炼。原客户端155级高级培养门槛、125级孔位及有效武将星级均为权威条件。

持久坏JSON/null/数组、坏缓存、资源负数、重复归属、越界星/阶/提炼、错误类型属性池、无对应生效档候选、跳号档位、坏材料培养及编号冲突均保留原档并拒绝。持久目标的语义坏档也不能被正常pending缓存遮蔽。正常历史缺字段用只读默认解释，仅真实成功写入所需字段，不做失败修复。

新增54项培养回归及3项通知回归。六种操作分别验证成功回包时hero/bag/wallet精确SQL、保留ID/绑定/额外字段、第二条SQL写后注入异常整批回滚、pending元宝和候选保持、一次重试；此外覆盖材料刷经验、空属性失败不扣费、持久坏档遮蔽、全部高级门槛、缺配置、返还独立ID、重复替换幂等。相关121/0、0跳过、0.907秒，jade-cultivation-release-focused-tests.log。目标四个生产TS文件使用ES2023/NodeNext/noEmit语义检查0诊断，不把仓库整体类型检查声称通过。

新增--jade-cultivation只允许20100/20101及jade-cultivation-atomic目录。实际原HeroCtrl强化两粉尘→一星，原cliSjBtn首次升阶→色6/阶1、再升阶→阶2/两条池ID；两颗未培养至尊材料各返50粉尘。原提炼四石→提炼1，原洗炼扣250元宝生成两候选，原替换不再扣费，实例1001、bind0保持。每次确认R20002先于对应成功包及SQL精确保存，并等待原客户端真正处理协议后再发下一操作。首次脚本只等raw WebSocket包导致第二次点击仍发20070，已修正为等待实际ysQhUiDt刷新；失败轮不计验收。

最终正常5项/真IPC停服同库冷恢复2项通过，jade-cultivation-native-acceptance.log输出NATIVE_OK。目录jade-cultivation-atomic/optimization-1793529623284；正常jade-cultivation-browser-1793529624378、冷jade-cultivation-browser-1793529635457。冷恢复逐字段对照完整hero/bag/wallet，复验六种非法/重复操作保持SQL。两轮页面、资源及原生分发错误0，已实看两条当前/候选属性、250洗炼、余额750及冷恢复界面。

共享通知回归：--jade-equipment正常3/冷2，目录jade-equipment-atomic/optimization-1793529556626（正常1793529557701、冷1793529567274）；--activity-common正常5/冷5，目录activity-common-boundaries/optimization-1793529575011（正常1793529576031、冷1793529595303）。已实看冷曹休两星候选及活动周六已领/重复拒绝状态；三套均独立端口、同库实际重启、错误0。证据根server/data/runtime-verification。

提交前协作者仍ac98e01，原未合活动/跨服内容继续隔离逐项审查。正式端口、数据库、时钟和备份不动，长时间稳定性仍暂缓。

最终完整回归3251/0、0跳过、83.449秒，jade-cultivation-release-full-tests.log；全量在补齐持久目标语义校验后重跑。20100/20101、19990/19991、19970/19971均以实际绑定确认释放，交接链接/资源593项0失败。

发布：业务3d0bc44、合并899b676；业务分支已推送，合并相关121/0、1.126秒，jade-cultivation-merged-tests.log。提交和合并前fetch协作者仍ac98e01。五入口与持续计划随发布更新，推送后核对远端引用。
