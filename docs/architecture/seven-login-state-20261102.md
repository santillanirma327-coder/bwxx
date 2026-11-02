# 七日登录持久边界（2026-11-02）

负责人Codex；基线6577ab1；分支codex/seven-login-state-20261102。持续目标active，用户叫停前逐批推进。

原客户端SevenLoginCtrl使用30801/30802，奖励来自seven_day_login_data#1。本批保留上海日界注册年龄、漏领补领、领取顺序及完成后入口移除规则。新增14项在HEAD旧版隔离回放13失败/1通过，复现正常缓存遮蔽坏SQL、坏钱包/背包被奖励覆盖和领取丢失metadata。

查询和领取分别检查sevenLogin持久记录与pending，坏JSON/null/数组、非法领取列表均拒绝覆盖；领取额外独立检查wallet/bag。合法pending优先、完整metadata保留。沿用commitMutation及提交后通知，失败不改变SQL/缓存/角色列/脏标记，不提交无关pending；成功时领取证据与奖励同时持久化。成功事务仍按既有约定保存合法pending。

Windows/Node.js24；server目录：

```powershell
node --test tests/sevenLogin.test.ts tests/sevenLoginState.test.ts tests/sevenLoginClient.test.ts tests/welfareEconomy.test.ts tests/welfareDurableState.test.ts tests/welfareDependencyState.test.ts tests/welfareRejectionBoundaries.test.ts tests/welfareQueryBoundaries.test.ts tests/activityCommonEconomy.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --seven-login-state
```

专项及相关305/0，日志seven-login-state-focused.log；新增14项，基线seven-login-state-baseline.log。完整3756/0/0跳过，236331.775ms，seven-login-state-full.log。验收套件已显式检查20180/20181、独立目录、工具及--cold选路，多套件同时选择仍拒绝。

原生使用隔离20180/20181、新game.db及客户端覆盖。首轮seven-login-state-native.log在切换日期时超时，尚未进入奖励检查，页面/资源/原生分发错误为空；保留failed证据。工具改用画布坐标的真实鼠标点击页签及领取按钮，未改客户端状态或经济断言。最终seven-login-state-native-mouse.log返回NATIVE_OK，目录seven-login-state/optimization-1793600149063；正常6项/实际同库重启2项通过，页面、资源、原生分发错误均0。实际查看04-all-seven-claimed.png（七档已领、领取灰）及06-real-restart-day-one.png（第一天已领，后续未解锁，领取灰）。

原始日志/账号/数据库只保留本机忽略目录server/data/runtime-verification，不入库。正式实例、数据库、时钟和备份未改，长期稳定性暂缓。fetch确认主线6577ab1、协作者仍ac98e01。

下一批：在线礼包30110/30111。独立内存SQLite探针online-gift-boundary-probe.log已复现查询建档及查询/非法档位拒绝提交无关pending；后续单独修复，不能将在线计时结算改成离线累计。

业务1d1acdb、分支文档4b1f32b、主线合并c20345a。合并后源码/测试/工具与最终被测分支差异为空；server目录相关305/0，4788.6502ms，seven-login-state-merged.log。一次误从仓库根目录启动专项因相对配置路径ENOENT失败，改按文档server目录运行后通过，未更改业务。
