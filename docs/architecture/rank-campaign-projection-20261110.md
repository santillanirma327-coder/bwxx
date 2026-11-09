# 主线进度榜独立只读投影（2026-11-10）

状态：实现、专项、全量、原生暖/冷、300角色改后负载及主线集成复验通过；持续目标 active。起始运行时为 `c278fc4`，工作分支 `codex/continuous-capacity-20261110`。

## 已复现问题

真实 15001 type3 只显示 `hangup.cur_id`，改前仍使用完整榜单快照，计算战力并读取/克隆副本历史。新增两个公开协议回归在原代码均失败：限制无关英雄/副本读取后，有合法 stage30 的角色从主线榜消失；同角色 pending 英雄损坏时，即便主线 stage30 合法也被排除。另确认类型3没有进入已有网络读取批次，突发请求反复计算完整榜单。

命令：`node --test --test-name-pattern='campaign packets|legitimate campaign score' tests/rankScoreProjection.test.ts`；结果 0/2，日志 `server/data/runtime-verification/continuous-20261110-campaign-baseline.log`。

## 执行计划

1. 保留完整榜单/战力/称号原契约，为主线榜增加独立 stage 标量投影；在线及保留失败保存的玩家每次刷新，离线维持原 30 秒缓存与统一失效语义。
2. 验证类型3的排序、分页、自身进度说明、外观/区域、缺失模块默认、历史查询只读和冷读取；正常包与原完整投影逐字段对照。
3. 压测工具增加 `--rank-type 2|3`，默认仍为 type2，并断言实际回包类型/人数/非空列表；使用真实 type3 混合负载建立改前与改后对照。
4. 原生 `--rank` 验收增加合法 stage30/12/外区50 的持久夹具，原榜单主界面鼠标打开主线榜，核榜首和自己的显示，真实停服冷启动复验；同时保留原 FC、头像详情和真实成长验收。
5. 专项、全量、隔离负载及原生通过后提交并同步主线。

## 已执行证据

改前负载命令：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 3`；证据目录 `server/data/runtime-verification/mixed-capacity/run-1794245089760`。进程实际退出1、`passed=false`，304 项失败：HTTP期限2、R15001超时228、R14002超时55、R10010超时17、IPC指标超时1、优雅停服超时1。服务端 ERROR 日志0不能视为通过；没有有效混合阶段、落盘核验或冷恢复结果，不比较其 p99，也不推断长期容量。

实现为 `campaign` 独立投影，仅读取只读玩家的 `hangup`，复用既有在线/保留源刷新、离线30秒缓存及统一失效；网络同批请求只构建一次该投影。完整/战力/称号路径保持原有快照契约。

- 相关专项183/0，日志 `server/data/runtime-verification/continuous-20261110-campaign-related.log`，包含协议坏来源基线、精确旧值对照、在线直接成长、失败保存保留、离线边界、调用者隔离及批次共享。
- 全量13641/0（143431.042ms），日志 `continuous-20261110-campaign-full.log`。
- `node tools/runOptimizationAcceptance.cjs --rank` 实际退出0；隔离目录 `server/data/runtime-verification/rank-query/optimization-1794245545350`。暖报告 `rank-query-browser-1794245547958`、真实停服重启后的冷报告 `rank-query-browser-1794245574183` 均通过，errors/nativeErrors/resources 全空。
- 已查看冷启动截图 `00-native-campaign-detail.png`：实际主界面鼠标打开征战排行榜，榜首30关、本人12关且名次2。原战力榜、头像详情、真实20004武将成长和冷持久结果同时通过。

实现已推送工作分支 `be9530f`。同命令改后负载目录 `server/data/runtime-verification/mixed-capacity/run-1794245845304`，混合阶段已完成：10200条命令、900场真实战斗（900胜）、900次实际主线榜请求且0失败；331.17条/秒，事件循环p95/p99/max为12.69/158.33/885.52ms，RSS峰值836.69MiB，CPU12.563秒。主线榜响应p95/p99为418.83/1145.25ms。父/首启服务子进程均为原默认参数（execArgv空、总堆4288MiB），没有引入前一批512MiB候选参数。

运行已于 `2026-11-09T17:42:23.596Z` 实际结束，退出0、`passed=true`、请求失败及服务端ERROR全空。SQL quick_check为ok，核300角色/300关卡/900战斗；300份培养存档均为88武将、6上阵、1000历史。同库真实停服重启后300/300冷登录恢复成功。冷子进程同为默认参数和4288MiB总堆。

两轮均为300角色、30秒、cultivated、rank-type3且使用同一压测工具；985份来源文件中仅本次四个运行时文件的哈希不同。失败基线未产生有效混合指标，不计算吞吐/延迟改善比例。该短测证明本轮工作量能完整完成，不替代长期容量结论。

主线合并 `e4aa86b`，`server/src` 树为 `474afe025d4ba895f3a60f209b1199db3a1df4aa`，与已验收实施分支一致。合并后命令 `node --test --test-reporter=tap tests/rank*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts tests/capacity*.test.ts`，192/0（2602.3367ms）；日志 `server/data/runtime-verification/continuous-20261110-campaign-merged.log`。

下一步审查榜单初次投影失败角色的恢复行为，先复现再确定是否修改；此前克隆和战力摘要候选已撤回，不继续无证据替换复制实现。
