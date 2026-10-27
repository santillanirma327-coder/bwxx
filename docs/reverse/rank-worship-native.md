# 排行榜膜拜边界与原生奖励

2026-10-28，负责人Codex，分支codex/rank-worship-native-20261028，起点d9ec3d5；新增失败复现、完整回归和原生正常/重启冷恢复均通过。

范围：保留15006每榜每天50声望及上海日界；复现并修复首次失败事务之外创建rankWorship、声望uint32越界仍成功的问题。预计rank.ts、rankWorship测试及独立原生工具；HTTP19520/WS19521和runtime-verification/rank-worship/game01.db/client01，不修改正式环境或全局时钟。验收需失败回滚/精确余额边界、真实按钮到账与奖励、拒重、独立第二榜、实际重启冷恢复。

## 修复

15006资格/余额读取改隔离投影，真正的rankWorship初始化移入既有commitMutation；首次写后失败恢复到原本没有该模块的状态，并保留原待存数据。按真实R12011.prestige uint32范围检查原始余额，负数/小数/非有限/非数字及本次50溢出均拒绝，不消耗榜资格或提前保存其他模块；恰好4294967295允许。原奖励数、膜拜榜名单、日界及排序不改，非本任务钱包服务不扩改。

## 自动验证

在server目录：

```powershell
node --test tests/rankWorship.test.ts tests/rankQuery.test.ts tests/arenaRecords.test.ts tests/crossRank.test.ts
node --test tests/*.test.ts
```

新增4项在起点全部失败（原4项通过），修后专项8/0、相关41/0；完整2296通过/0失败/0跳过，62.89秒。证据rank-worship-baseline01.log、rank-worship-focused01.log、rank-worship-full01.log位于server/data/runtime-verification/。覆盖write-after钱包故障、首次无默认模块与SQL/脏数据回滚、重试、上限溢出不领、精确上限可领、下一个榜仍保留资格、五种损坏余额。

## 原生与冷恢复

仅19520/19521及专用rank-worship/game01.db、client01、logs，WORLD_LEVEL108。server目录在两个服务/验收窗口设置相同环境：

```powershell
$env:HTTP_PORT='19520'; $env:WS_PORT='19521'
$env:DB_FILE='data/runtime-verification/rank-worship/game01.db'
$env:GAME_WEB_ROOT='../client'; $env:GAME_OVERRIDE_ROOT='data/runtime-verification/rank-worship/client01'
$env:LOG_DIR='data/runtime-verification/rank-worship/logs'; $env:WORLD_LEVEL='108'
$env:BROWSER_ORIGIN='http://127.0.0.1:19520'; $env:ACCEPTANCE_OUTPUT='data/runtime-verification/rank-worship'
node tools/prepareAcceptanceClient.mjs --offline
# 服务窗口：node src/main.ts
node tools/prepareAcceptanceClient.mjs
node tools/rankWorshipBrowserAcceptance.cjs
# 核PID/创建时刻/命令/双端口/专库后停服，同库启动服务
node tools/rankWorshipBrowserAcceptance.cjs --cold
```

- 正常四项，rank-worship-browser-1793135148820/report.json：实际鼠标点击战力膜拜50、征战独立再50；三次真实17021均精确原资源base_id6×50（原客户端名称为“名望”，服务端label为prestige/声望），奖励窗口实际渲染、即时12011/已膜拜章/隐藏按钮与红点、重复不领。另一个隔离角色真实点击到uint32精确上限，下一榜真实点击收到原错误提示、无弹奖、资格/SQL/精确余额不变。
- 实际服务重启冷两项，rank-worship-browser-1793135306890/report.json：普通角色100与两榜已领恢复，两次拒重；满额角色4294967295与FC已领恢复，原征战按钮仍可点但拒绝溢出。正常/冷页面、派发与资源错误均0；正常奖励和超额提示、冷两榜已领截图实际查看。
- 本机自有PID5240、冷PID22192均核创建时间/命令/双端口/专库后停止，端口空闲；正式9000/9001、库与账号及GM时钟未动。测试账号/DB/原始报告不提交。

下一批复现其他原生榜详情的figure0配置缺失，按实际入口补齐同类中断保护；不伪造模型或排名数据。

业务8c7a4b7合入8a30adc，合并后九组相关99/0，证据rank-worship-merged01.log；没有新增协议，585处理器/0重复保持。
