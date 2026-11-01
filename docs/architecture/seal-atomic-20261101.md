# 宝器五种操作原子保存与培养返还（2026-11-01）

基线main c852731，分支codex/seal-atomic-20261101，协作者仍ac98e01。用最终51项真实配置/Player/Repo/SQLite测试回跑精确旧seal.ts（只将本地依赖改为file URL），51项中1项通过、50项失败，seal-atomic-valid-baseline.log及隔离源码/测试保留在seal-atomic-valid-baseline目录；唯一通过的是原本正确的批量强化停在最后可支付完整等级。没有把初期对重复ID的错误预期算作最终基线证据。

20040穿戴、20041脱下、20042强化、20043精炼、20044分解改为sealMutationPlan独立副本计算；成功后Player.commitMutation安装实际变化的hero/bag/wallet及原pending。R17000、R20002、R12011先计算快照，提交后依次发送，成功包在装备/资源快照之后；通知、排名失效和系统同步也在afterCommit。拒绝不建默认档、不提交原pending，SQL任何部分失败恢复缓存、材料、资源、孔位成长和allocator，不发成功通知。

原20065天命事务及批量培养上限不改，五种操作继续执行羁绊共享限制，强化继续受地宫锁定；现行“不足费用时停止在已支付的完整强化等级”保持。有效配置中的消耗及下一等级同时存在才可培养，不允许缺配置免费升级。

原客户端明确规则：

- main.beautified.js:getSealDataList→findSealGoodsByGroupAndTypeAndRealm只展示相同阵营宝器，因此伪造穿戴也核对item.realm和heroBase.realm。type1/2决定两个孔位；无需补造额外等级门槛。
- getSealJlData将hero_seal_data#3.num映射到#6的to_bid；getSealCultivateUiData精炼成本包含它和loss。findSealGoodsNum只计强化、精炼、天命均0的同款材料。现补扣这部分宝器，按配置颜色映射、只吃未培养实例，不吞培养过的同款；不足任一成本整批拒绝。
- getReward/getResReWData：白板分解返item20=器魂，旧实现错误使用hero_soul=将魂。培养过的宝器返白板及#2.back、#3.back、#3.return_num→#6材料、天命#3.return，与实际原生“100%返还”说明及预览一致。返回原实例ID/绑定/额外元数据，只清已返还的3/4/11成长及lev；同款返还材料使用安全新ID。没有自行猜返还比例或追加收益。
- 客户端getSDataBag把stack展开为多个tag，但send20044同一stack各卡片都发相同实例ID、num1。因此先汇总每个ID的数量，再对照原库存；合法多选全量处理，超库存、零/小数、未知混入整批拒绝。预先核对原始归属，不能把本批返还稍后才创建的ID当成原材料。

孔位dragon_seal_list是已穿戴成长的权威投影。旧卸装仅移动实例却留下投影，会让培养返还后空孔仍享有同份成长；现卸装/替换先把权威强化/天命复制回原实例并清空源孔，穿戴时安装新实例成长，其他孔位和精炼不动。保留缺投影的旧实例成长，实例本身元数据不丢。没有让退回的培养材料和武将成长同时保留。

严格保护持久坏JSON/null/数组、坏缓存、负资源、重复实例/武将/孔位/成长行、背包/已穿戴/其他装备交叉引用、异常绑定/属性、带培养堆叠和编号冲突。缺背包的真实卸装成功时创建大于已有装备ID的allocator；失败的首次请求不创建hero/bag/wallet。旧缺列表只在成功移动时建立。

51项新增回归覆盖五种操作精确SQL先于成功、第二条SQL写后异常回滚和一次重试、完整元数据/原ID、拆堆、培养分解所有返还及新ID的失败恢复、合法同ID多卡和非法总量、精炼材料筛选、阵营、缺配置、坏持久记录遮蔽、旧缺模块及源孔成长转移。回调断言单独捕获后在调用外检查；冷Player测试使用当前session.player，避免验证原fixture缓存。相关112/0、0跳过、0.993秒，seal-atomic-release-focused-tests.log；完整3302/0、0跳过、78.529秒，seal-atomic-release-full-tests.log。两生产TS文件ES2023/NodeNext/noEmit语义检查0诊断，不声称整个旧仓库类型检查通过。

新增--seal-atomic严格限制20110/20111和seal-atomic目录。最终正常4/实际IPC停服同库冷恢复2通过，seal-atomic-native.log输出NATIVE_OK。目录seal-atomic/optimization-1793545047952，正常seal-atomic-browser-1793545049058、冷seal-atomic-browser-1793545058889，证据根server/data/runtime-verification。

实际原HeroCtrl穿戴从1101数量2拆独立2000，旧800退回且绑定/metadata保持；真实培养界面按钮强化1、精炼1，精确扣500器魂、40000铜钱、5精炼石及1同款白板。原生脱下携带成长并清空孔位。原getResReWData对2000给出蓝宝器1、白同款1、器魂500、铜钱40000、精炼石5，原send20044执行后逐项SQL一致；再选同ID1100的两张原生白板卡，消耗两件得1000器魂，零将魂和元宝费用。实际R20002先于成功包，等待原客户端真实模型刷新后再操作。

正常/冷恢复均复验异阵营、空孔培养、超库存多卡、零数量、未知混合，SQL保持。冷恢复完整hero/bag/wallet及清空孔位、原ID/返还新ID/绑定/allocator逐字段相等。两轮页面、资源、原生分发错误0；已实看最终精炼1/12及三项下一档成本、冷蓝白板器魂2000原生分解预览。两端口以实际绑定确认释放。

本批无跨服候选注册或未设计经济规则。正式端口/库/时钟/备份不动，长时间稳定性继续暂缓；继续未合活动/跨服和主线其他已确认的实例/保存边界审查。

发布：业务6345469、合并9552bb6；工作分支已推送，合并相关112/0、1.323秒，seal-atomic-merged-tests.log。提交和合并前协作者仍ac98e01，入口和持续计划同步发布后核对远端引用。
