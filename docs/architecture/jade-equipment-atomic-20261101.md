# 玉石穿戴、脱下和交换原子保存（2026-11-01）

基线main 6e753b8，分支codex/jade-equipment-atomic-20261101。真实Player/Repo/SQLite的初始10项回归全部失败，jade-equipment-atomic-baseline.log：20050/20051/20052先回成功但SQL仍旧；注入保存故障没有进入保存流程；同一武将同一孔位的swapEquip两次splice同一数组，可能丢失另一孔位；交换不验证等级/类型，穿戴还会把锦囊type4特殊例外错误用于减伤玉石。

三种操作现在共用jadeEquipmentPlan纯计划：读取并校验持久hero/bag及当前权威缓存，再脱离源对象计算所有权转移。正整数参数、真实玉石配置/孔位类型、玩家等级与heroLinkEffective有效星级均在移动前核对；同格、两边空格和非法跨类型拒绝。既有同一实例在武将间交换，保留完整培养exattr、绑定、等级和额外元数据；脱下按原ID回包；未培养堆叠只拆一件，用独立新ID并递增allocator，带培养堆叠和落后/冲突编号拒绝。交换验证的是实例守恒，没有新造请求编号或交换冷却规则。

持久坏JSON/null、坏缓存根、重复武将/实例/孔位、背包与穿戴重复归属、其他装备引用玉石实例、坏培养字段均保留并拒绝，不用空档替代。旧缺jade_list只在成功移入时建立；确实缺bag的脱下成功时建立新背包，起始编号大于所有已有装备实例。缺武将、空孔位或其他拒绝不建默认模块，不提交原pending资源。

计划由现有Player.commitMutation一起保存hero、必要bag及原有pending数据。背包全量R17000、武将R20002和角色快照先在previewPlayer上计算，并作为afterCommit效果按顺序发送，成功包在装备更新之后。notifyBagChange、markSystemDirty、排名失效及成功日志也仅在提交后执行；计划/SQL失败不排任何成功或装备通知。没有改动全局SystemSync和其他装备共用辅助函数。

28项新增回归包括原3种成功回包时已经能读到精确SQL、两模块身份和培养/绑定保持、第二/第三条SQL写后失败整批回滚、pending元宝保持与一次重试、零失败背包事件、正确拆堆、8种坏归属/属性/编号、两模块坏JSON/null缓存遮蔽、旧缺槽位及缺背包成功迁移、非法参数与等级/类型守卫。成功回调中的断言错误单独捕获并在调用后检查，避免afterCommit容错吞掉测试断言。相关64/0、0跳过、0.885秒，jade-equipment-atomic-release-focused-tests.log；完整3194/0、0跳过、74.697秒，jade-equipment-atomic-full-tests.log。ItemStack的类型导入同步改到实际定义initialSave.ts。

新增--jade-equipment严格使用19990/19991和jade-equipment-atomic目录，独立jadeEquipmentBrowserAcceptance.cjs。原客户端实际点击“抢来穿”，1001/1002在两个武将间同库保存、培养与绑定不变，随后原生脱下1002回背包；重复空孔脱下拒绝。实际点击背包“穿戴”，从1003数量2拆出2000穿到目标，1003剩1、next_id=2001，1002仍在背包。真实R20002先于相应成功回包，钱包全程不扣费。五种伪造/重复输入逐项保持SQL：同格、跨类型、type4错孔、把已穿戴2000当背包实例、空孔卸下。

正常3项/真IPC停服同库冷恢复2项通过，jade-equipment-atomic-native.log输出NATIVE_OK。目录jade-equipment-atomic/optimization-1793527746269，正常jade-equipment-browser-1793527747375、冷jade-equipment-browser-1793527757067；证据根server/data/runtime-verification。冷启动逐字段核对完整hero/bag/wallet、2000独立ID、1001/1002培养、绑定和allocator，再复验五种拒绝。两轮页面/资源/原生分发错误0。已实看冷已穿戴候选的曹休两星生命玉石和对应拒绝提示；19990/19991均经实际绑定确认释放。

这批改动覆盖三种移动操作。检查同时发现另六种培养处理器仍引用缺少的EquipAttrType.ysAttr1/ysAttr1_t；已在独立SQLite实际复现20073返回“没有可洗炼的属性”但1000→800元宝，随后flush仍保存800，记录jade-cultivation-current-probe.json/.log及唯一时间戳probe数据库。接下来立即处理培养词条常量、扣费/材料/候选字段与六种操作事务；没有将这些尚未完成的培养路径算作本批通过。

提交前协作者仍ac98e01。正式端口、数据库、时钟与已有备份不动；长时间稳定性继续暂缓，原活动/跨服候选依持续计划推进。

发布：业务d525526、合并836e1a2；工作分支已推送，合并相关64/0、0.950秒，jade-equipment-atomic-merged-tests.log。提交及合并前协作者仍ac98e01，入口和持续计划同步发布后核对远端引用。
