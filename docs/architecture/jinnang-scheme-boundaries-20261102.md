# 锦囊预设持久记录与查询边界（2026-11-02）

基线main 616cbef，分支codex/jinnang-scheme-boundaries-20261101。开始、提交前fetch核对协作者仍为ac98e01。已有预设功能、初始8/上限20、每次扩容100元宝、普通/特殊孔位和武将权限保持；12902仍仅为推送。

12903/04/05/06/08/09/10/11写入前分别校验实际需要的SQL和缓存分片。坏JSON、null、数组或错误方案结构不能被正常缓存遮蔽，不能当作缺档重建容量或扣费。hero/bag归属及涉及的钱包也校验；拒绝保留原始SQL及updated_at、合法pending和脏标记。修复持久记录后可用原待保存元宝精确重试一次。

12901/12907在readMany取得的权威待保存视图上创建独立preview，不为查询创建真实缺模块，也不缓存一次缺失以挡住后来入库的记录。无法解析但已存在的记录返回安全空响应。缓存有合法待保存名字时仍优先展示，不强行用SQL旧名字覆盖。null/false/0不是缺档；旧武将缺jinnang_list只在投影中按空处理。

schemeInventory的缺bag allocator取全部已有装备实例最大值之后；独立equipmentIds helper同时供单件锦囊穿戴复用，排除field_list的非装备ID。方案拆堆以原始全部归属为编号下界，不能因计划临时移除高ID穿戴而错误允许落后编号。合法旧ID1/2仍可拆3，没有新加1000最低线。实例绑定、额外metadata和方案对真实实例的引用保持。

成功后的装备、背包、角色和方案快照在原commitMutation内部的preview上计算，再afterCommit发送；真实玩家只写本次所有权/方案/元宝，不因发布默认投影产生无关模块。原子事务、快照先于成功包、提交后通知和排名失效保持。

46项新增回归初始40项为1过39失败；最终46项回跑精确616cbef的模块和服务，3过43失败（仅重写本地依赖及原配置绝对URL），jinnang-scheme-boundaries-valid-baseline.log与同名目录保留。相关321/0、0跳过、2.657秒，jinnang-scheme-boundaries-initial-tests.log；完整3401/0、0跳过、75.844秒，jinnang-scheme-boundaries-release-full-tests.log。五生产文件定向TS检查与精确旧代码对照均仅有同一个原存node:fs类型声明缺失（环境无@types/node），未新增诊断，也不声称整个仓库类型检查通过。

新增--jinnang-scheme-boundaries，仅使用20130/20131和隔离jinnang-scheme-boundaries目录。正常9项、实际IPC停服同库恢复4项通过；jinnang-scheme-boundaries-native.log输出NATIVE_OK。证据根server/data/runtime-verification，最终库目录jinnang-scheme-boundaries/optimization-1793549678922，正常jinnang-scheme-boundary-browser-1793549680010、冷jinnang-scheme-boundary-browser-1793549702731。

实际原生按钮保存常用方案、跨武将应用1000并退回1001/保留特殊1002、一键卸下/自动穿四普通孔位（叠堆拆2000，next_id2001且metadata保持）、100元宝扩容8→9、改名、编辑12903及删除临时方案2均通过。冷库精确hero/bag/wallet/schemes相等，保留900元宝、容量9、改名方案1和nextId3。坏JSON/null及真缺档三个角色两轮实际查询及八种拒绝均保留原始方案行、货币和实例。不存在方案/伪造材料也拒绝。六张原生截图均已实看，最终冷画面四件已装、方案1/9、900元宝正确；JS、资源、原生分发错误均0，两端口释放。

首次原生脚本编辑后点被覆盖的主界面导致Missing12901，已改为通过原有武将页面切换关闭覆盖层；该失败轮不计通过，未修改客户端或生产规则。正式端口、库、时钟和备份不动，长期稳定性继续暂缓。接续核对协作者增量及活动/跨服候选，先处理有配置/原生依据且可独立验证的缺陷。

发布：业务93fe443、合并a150a2a；工作分支已推送，合并相关341/0、2.797秒，jinnang-scheme-boundaries-merged-tests.log。五入口及持续计划更新，文档/资源链接616项0失败，提交/合并前协作者仍ac98e01。
