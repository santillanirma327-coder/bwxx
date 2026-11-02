# 抢购周限购后台保护（2026-11-03）

负责人Codex，基线f1480ff，实施分支codex/snapup-background-20261103，业务8ed5ea2。接续[充值/VIP后台保护](recharge-background-20261103.md)，只保护共享福利记录中既有snapupWeek规则，保持UTC+8周一、原SKU限购、旧无日期记录及跨周重置机制。

## 问题与修复

snapup-background-probe/probe-1793653773017/report.json三份独立内存SQLite已复现：真实福利登录后，字符串/负数/非周一起点的持久snapupWeek经19026安全关闭，后台flush仍返回true并用健康缓存覆盖。原专项36项2通过/34失败，902.3062ms，snapup-background-baseline.log。

抽出原snapupWeekStart/assertSnapupSave为独立纯校验文件snapupValidation.ts并保留原导出，避免循环依赖。assertWelfareSave复用原抢购校验；readSnapupState首次读取前安装同一个完整福利保存守卫，防止两类入口相互覆盖成较弱规则。缺字段老档、完整metadata和其他福利领取记录保持。

专项扩40项，覆盖五种坏周字段×五种保存方式、坏pending、真实World.tick、退出/离线保留、顶号/切角、部分SQL失败重试，以及首次抢购读取安装完整守卫、普通福利/抢购守卫互不削弱。初259/0，补首次读后263/0；最终相关546/0、20038.6818ms，snapup-background-related-final.log。

## 原客户端验收

- 新后台套件20390/20391，独立SQLite/客户端覆盖/开服时间，正常4组/真正停服同库重启1组通过；snapup-background/optimization-1793654713443，snapup-background-native03.log。
- 原SKU201按钮三次真鼠标，每次先扣1980元宝再发开服150天配置100011的全部奖励，独立总账对齐，次数1/2/3，第4次拒绝。原奖励含1980元宝，因此最终余额仍100000，另有真实玉石道具入库；不能用净余额不变声称未扣款。现金累计、充值天数及无关gift11=7保持。
- 注入非法周字段后，真实顶号saveAll、26秒后台、11102无关事务、真实断线/12秒离线均拒绝覆盖；只恢复隔离注入行后自动重试，重入及同库重启完整四模块一致，原按钮3/3已售罄且拒重。页面/资源/原分发异常均0。
- 新重入与冷启动两图均实际查看：珍稀玉石礼包3/3、灰色已售罄、余额100000；无奖励弹窗，原聊天浮钮仍在。
- 原抢购套件正常6组/真正同库重启5组通过，snapup-sku-identity/optimization-1793654495533，snapup-background-native-regression.log。修正旧工具把商品当现金充值的历史假设，保留四次原卡片鼠标、同价SKU奖励差异、每次精确元宝费用及全部原奖励；保留旧限购、等级及未来周保护。已实看原46卡2/2售罄图，页面/资源/分发错误0。

失败记录保留：native01为新工具start变量作用域错误；native02在两核Idle并发浏览器下候选登录30秒超时，尚未进入后台检查。修正变量并把新旧工具页面等待改120秒，native03完整通过；没有因此改变运行时、金额或状态断言。

完整4676/0、592619.4578ms，无取消/跳过，snapup-background-full01.log；完整运行期间仅修验收工具，运行时和测试内容未变。业务提交8ed5ea2与最终原生工具一致。

主线合并9f6db42，运行时/测试/工具与验收分支树一致；合并后546/0、11345.6843ms，snapup-background-merged.log。随后发布主线及实施分支。

全部证据在server/data/runtime-verification；Windows/Node24.22.1，测试/浏览器共享affinity3、Idle。20390/20391及20150/20151已核无监听；正式9000/9001、玩家数据、系统时钟和备份不动，持续目标active。

下一项：welfare-reward-overflow-probe/probe-1793655000527/report.json四份独立SQLite，30107/月卡、30114/成长基金和12304/超值基金在元宝4294967295上仍成功并持久写成超上限；30102当前第1天不奖励元宝则保持。只是有界问题探针，不代表其他奖励全有问题，也不是修复验收。
