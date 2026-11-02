# VIP持久记录与任务进度保护（2026-11-02）

负责人Codex；基线dc90fda；分支codex/vip-durable-state-20261102；Codex内持续目标active。

12401已有独立预览，12403/12405已有奖励和晋升原子保存。本批复现的是正常缓存遮蔽坏SQL：已领列表、钱包余额和英雄/征战/普通塔进度的持久证据损坏时，原入口仍能按缓存领奖或晋升并写回。28项旧版回放中22失败、6通过，未把原有只读和原子事务重新当作缺失功能。

新增vipStateValidation在12401/12403/12405实际入口分别检查SQL与pending。查询/激活检查充值记录，领奖再检查钱包；按当前未领任务或本次任务选择hangup/hero/dungeon进度来源，战力任务额外查hero/formation/bag基础结构。已领任务不扫描无关进度，激活只依赖领取证据。根坏JSON/null/数组及非法计数不归一化为可领奖进度，合法pending和旧可选字段保持。

坏档12401返回当前权威VIP等级，并明确列出本档全部任务progress0/status0；不能返回空任务列表，因为原VipCtrl会将省略任务算作已领取，显示4/4并打开激活按钮。新测试抽取原客户端updateScmd12401函数实际消费关闭结果，证实num0/task_num4。12403/12405只返回失败，原SQL/角色列/领取与货币/缓存/脏标记和无关pending保持。正常资格、奖励数额、原自动晋升和显式激活规则保持。

28项新增包括坏充值概况三根类型、已具资格的坏钱包/充值领奖、完整已领但坏SQL的激活、三个进度源坏根类型下查询/领奖、四个真正合法任务成功和冷读、坏pending、原客户端0/4消费、SQL角色写后失败重试。合法任务1/14/27/41、旧镜像及现有69项回归均保持。相关160/0（3935.3675ms），日志vip-durable-focused.log；回放vip-durable-baseline.log使用git show dc90fda的原recharge.ts。

Windows/Node.js24.22.1，server目录：

```powershell
node --test tests/vipDurableState.test.ts tests/vipUpgradeEconomy.test.ts tests/vipInfoIsolation.test.ts tests/vipAttributes.test.ts tests/vipAttributeSync.test.ts tests/rechargeStateBoundaries.test.ts tests/privilegeSettlement.test.ts tests/welfareEconomy.test.ts tests/activityCommonEconomy.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --vip-durable
```

原生复用独立29730/29731、vip-info-isolation新库/客户端覆盖及真实同库重启工具。正常原普通塔41任务按钮仍发30元宝、保存VIP2与镜像2，并同步英雄/好友战力；最高VIP13旧镜像0查询保持只读。额外在已登录角色依次注入recharge/wallet/hero坏SQL，原12401实际显示0/4且激活按钮隐藏，12403/12405拒绝，全部模块SQL和角色列保持；finally只恢复本次注入记录，同库重启后重复。此验证不代表全项目损坏进度模块的冷登录均完成保护。

原始证据位于本机忽略目录data/runtime-verification，不提交账号和数据库。完整/原生最终结果补下方。其他属性成长模块的全部字段、战力任务的全部深层依赖仍按具体模块继续审查；正式实例/时钟/备份不动，长期稳定性暂缓。下一批复核协作者未合入候选及主线其他明确缺口。

业务40a8416；完整3742/0/0跳过（157999.6892ms），日志vip-durable-full.log。首轮原生正常4项/冷3项通过，NATIVE_OK，日志vip-durable-native.log，目录vip-info-isolation/optimization-1793591046648。正常/冷坏充值0/4截图已实看、激活按钮隐藏。复核发现工具坏hero用例的请求29实际依赖军团计数，现改请求本档真正依赖hero的42并重跑；hero具备资格的领取则由新增单元task27覆盖，工具不冒称42本身满足资格。

最终原生正常4项/实际冷3项通过，NATIVE_OK；日志vip-durable-native-release.log，目录vip-info-isolation/optimization-1793591196731，已含正确hero请求42。最终冷0/4截图已实看；页面、资源及原生分发错误0。运行时代码与完整3742项被测版本一致；协作者fetch仍ac98e01。

主线合并d67ca45；合并后运行时/测试/工具与最终被测分支差异为空，相关160/0（3308.7742ms），日志vip-durable-merged.log。
