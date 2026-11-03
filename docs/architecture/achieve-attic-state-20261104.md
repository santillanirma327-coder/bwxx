# 成就武阁来源保护（2026-11-04）

负责人Codex，基线b77c70d，分支`codex/achieve-attic-state-20261104`。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现和边界

四份SQLite `achieve-attic-state-probe/probe-1793742809276`确认heroAttic坏JSON或star字符串1暖冷5810仍发8001001物品50个、状态2，坏原文保持；日志`achieve-attic-state-preflight01.log`。125草案旧版3通过/122失败（3214.435ms），`achieve-attic-state-baseline01.log`；正式对照后追加。

复用已有atticState原seed/版本/游标/配置星级与进度校验，不新增格式或成长规则；实际Player读取SQL/pending并安装自有Repo保存守卫，纯read桩保留原校验行为。成就刷新/预览和绑定/顶号前先校验真实来源；缺失旧模块仍缺失，不创建默认seed，metadata保持。

## 实现与验证

业务提交`303d8e6`。正式旧版对照`achieve-attic-state-baseline02.log`：125项，3通过/122失败，1739.9044ms。相关首轮`achieve-attic-state-focused01.log`为2903通过/1失败；原heroAtticCombat夹具覆盖read后，readValidated箭头函数仍闭包读取旧modules，导致职业加成为空。夹具改为通过this.read读取当前源，未放宽运行时校验；第二轮`achieve-attic-state-focused02.log`为2904通过/0失败，151869.5432ms。

新来源`achieve-attic-state-native01.log`正常5项/真正同库重启1项通过，证据`achieve-attic-state/optimization-1793743698012`。原101/5810/5401鼠标按钮拒绝坏武阁，后台计时、无关设置事务、顶号拒绝、离线与真正停服重启保留损坏原文；只修复注入行后分别完整领取500元宝、武牌50和战法令2，历史、背包与受保护装备不变，重入拒绝重复领取。

原武阁`achieve-attic-state-gameplay-native01.log`正常7项/真正同库重启1项（七角色）通过，证据`hero-attic/optimization-1793744282293`。实际单次/十连共消耗44页、draws22；临满单步和30令保留150材料，四房间共用升星面板，真实三星职业天赋战斗自然结束，五星满额拒绝1000令，3页不足和79级拒绝均通过。真正停服再启后逐角色核对seed、游标、进度、材料与武将快照，并重试上限、材料、等级和提前升星拒绝。

旧云游来源`achieve-attic-state-old-dice-native01.log`正常5项/真正同库重启1项通过，证据`achieve-dice-state/optimization-1793744585112`，日志末尾NATIVE_OK。

已实看5810原奖励弹窗武牌50，以及原武阁真正冷五星面板四项1100/1100、五星和“已达上限”；不是只根据脚本返回值判定画面。完整`achieve-attic-state-full01.log`为8466通过/0失败，468013.8146ms。正式9000/9001、玩家数据、游戏及系统时钟、既有备份未改。

## Git交付

实施分支6016728已推送，主线合并7efadab且server/src、server/tests、server/tools树一致；合并后achieve-attic-state-merged01.log为2904通过/0失败，92396.1689ms。文档/资源967项0失败；发布主线并核对远端后继续好友共享来源。
