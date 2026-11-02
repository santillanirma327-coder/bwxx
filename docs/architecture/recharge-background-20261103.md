# 充值/VIP后台存档保护（2026-11-03）

负责人Codex，基线0cb9350，实施分支codex/recharge-background-20261103，业务d1f863e。接续[七日登录后台保护](seven-login-background-20261103.md)，仅把充值既有结构校验接入后台存储入口，保持普通充值、首充、特权及VIP任务原规则。

## 问题与实现

请求入口虽分别检查真实SQL和pending，健康缓存仍能在定时flush、saveAll、顶号、断线、批量及无关事务中覆盖坏充值证据。三份独立内存SQLite探针见recharge-background-probe/probe-1793652476531/report.json；原36项回归1通过/35失败，recharge-background-baseline.log，925.8114ms。

assertEconomicState在读取recharge前注册Repo保存守卫，复用assertDependency原字段规则，回调不捕获玩家/session。Repo分别验证原SQL和待写内容，坏JSON、null、数组或坏领取/累计/特权字段拒写，失败保持pending并允许只修注入行后精确重试。没有改造钱包/背包规则或充值收益。

新增38项覆盖五种SQL损坏与五种保存入口、坏pending、实际World.tick、Session.cleanup、顶号/切角、跨角色原子事务、部分SQL回滚及冷Player；另以真实bumpVipTask验证计数13保留与重试，并验证首次拒绝12301查询也安装守卫。合法老字段和metadata保持。专项38/0，866.566ms，recharge-background-extended.log。

相关初201/0；扩展512项时有2项在造坏档阶段被新Repo守卫提前挡住，改为直接SQL注入而不削弱断言，512/0。最终补两项后514/0，19110.4868ms，recharge-background-related-final03.log。原生及运行时代码随后未改。

## 原客户端验收

- 新套件20380/20381、独立SQLite和客户端覆盖：正常4组/真正停服同库重启1组通过，recharge-background/optimization-1793653117795，recharge-background-native01.log。
- 原普通充值6元按钮真鼠标，独立总账精确增加66元宝、money6、daily6、total6及一个充值日期；原12302/type1首充第1天完整奖励逐项对账。原VIP累计、任务已领、特权次数/期限和metadata保持。
- 坏JSON经过实际顶号saveAll、26秒后台、11102无关事务、真实断线及12秒离线仍保留；仅恢复隔离注入行后World自动重试，重入与同库重启拒绝重复首充奖励，四模块完整状态一致。页面/资源/原分发异常均0。
- 两张新截图均实际查看：普通充值原价和余额100066显示正常，重入图有“请领取第2天奖励”拒重提示，冷启动图无提示；原聊天浮钮均在，不称无遮挡。
- 原VIP持久套件正常4组/真正同库重启3组通过，vip-info-isolation/optimization-1793653189640，recharge-background-vip-regression.log；含真鼠标领奖晋升VIP2、30元宝、战力同步、只读与坏SQL安全关闭。
- 原元宝商品正常4组/真正同库重启2组通过，gold-products/optimization-1793653306493，recharge-background-gold-regression.log；保留普通现金充值与元宝商品不计现金进度的区别。

首轮完整4634/0、498927.4543ms，recharge-background-full01.log。运行中修正上述测试SQL注入并新增2项后，最终完整4636/0、394146.875ms，无取消/跳过，recharge-background-full-final.log；最终完整启动后没有再改运行时、测试或工具。

主线合并9d265d7，运行时/测试/工具与验收分支树一致；合并后514/0、12093.2697ms，recharge-background-merged.log。随后发布主线及实施分支。

全部证据位于server/data/runtime-verification。Windows/Node24.22.1，测试与浏览器共享affinity3、Idle。20380/20381、29730/29731、20240/20241已核无监听。正式9000/9001、玩家数据、时钟和备份不动；持续目标active。

下一项已预审：snapup-background-probe/probe-1793653773017/report.json三份独立SQLite，真实WelfareModule.onEnter后分别注入字符串、负数和非周一起点snapupWeek。19026均安全关闭，但后台flush仍true并覆盖SQL；仅是问题复现，尚未修复或原生验收。
