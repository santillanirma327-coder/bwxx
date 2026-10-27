# 排行榜查询隔离与实时资料

2026-10-28，负责人Codex，分支`codex/rank-query-readonly-20261028`，起点`ae42d4f`，专项、完整回归与原生正常/实际重启冷恢复通过。

World.rankEntries会直接对真实在线Player调用战力、挂机、竞技场、地牢和困难塔默认读取器；30秒缓存又返回同一Player引用和旧的在线分数。RankModule15001还通过getWorshipSave、buildLooks、跨服收集/隐私等初始化查询者/榜上玩家。目标：只读隔离投影，保留离线30秒缓存但刷新真实在线/待重试保存数据；身份/区号保护及登录退出失效，不把默认模块/派生数据污染真实玩家。15006膜拜、50声望、独立榜次数、上海日界及各种榜门槛/排序保留。

预计文件：world.ts、rank.ts、新rankQuery.test.ts、专用原生工具及本文；先失败复现，再相关/完整回归、独立19510/19511与runtime-verification/rank-query/game01.db/client01原生榜单/实际点击12064/在线成长重拉/冷恢复，无GM全局时钟修改。

## 实施与边界

- World的本区/跨服来源统一隔离Player投影，真实在线和失败待重试保存优先，但严格核对角色ID和区号。离线仍缓存30秒，返回者无法修改真实玩家或后续读者；每次刷新在线即时成长，登录/退出及保留失败保存使缓存失效。
- 15001各本区/跨服/军团/炎山/活动榜外观、膜拜标记、收集及隐私读取均隔离。15006真实事务、50声望、独立榜次数和上海日界不改；现有排序、门槛和称号/活动/冥沼消费者保留。
- 原生发现RankFcViewUi对figure0读取null.base_id，导致后续榜单未入列表。双客户端只对此方法增加缺配置时清旧动画并继续；不虚构角色外观，不宣称缺模型美术已补。tools/patch_rank_figure_client.js严格定位、双端预检、幂等修复。

## 自动回归

server目录执行：

```powershell
node --test tests/rankQuery.test.ts tests/rankFigureClient.test.ts
node --test tests/rankQuery.test.ts tests/rankWorship.test.ts tests/crossRank.test.ts tests/trialRanking.test.ts tests/yanshanRanking.test.ts tests/arenaRecords.test.ts
node --test tests/*.test.ts
node ../tools/patch_rank_figure_client.js
node ../tools/proto_gap_audit.js --json
node ../tools/verify_handoff.js
```

- 新服务端9项起点全部失败，修后9/0；覆盖全部支持榜、真实SQL/global/脏模块、未落盘成长、缓存抗污染/只扫一次、跨服、陈旧身份、保留失败保存、登录退出。
- 客户端VM8项起点4失败，修后8/0；缺模型0/未知值、有效模型准确资源/缩放、复用动画、真实15001处理器仍排入第二人。最终专项17/0，相关48/0。
- 最终完整2292通过/0失败/0跳过，62.95秒，证据server/data/runtime-verification/rank-query-full02.log。较早full01仅服务端2284，不冒充最终结果。
- 审计585处理器/0重复、184静态候选、409发送表未注册；交付198/0。曾误用网络协议工具protocolAudit.ts --json，已改用根tools/proto_gap_audit.js，不改其行为。

## 原生验收与可复现步骤

仅使用HTTP19510/WS19511、runtime-verification/rank-query/game01.db、client01及logs，WORLD_LEVEL108；正式环境与时钟保持原状。准备客户端后启动服务，再运行：

```powershell
$env:HTTP_PORT='19510'; $env:WS_PORT='19511'
$env:DB_FILE='data/runtime-verification/rank-query/game01.db'
$env:GAME_WEB_ROOT='../client'; $env:GAME_OVERRIDE_ROOT='data/runtime-verification/rank-query/client01'
$env:LOG_DIR='data/runtime-verification/rank-query/logs'; $env:WORLD_LEVEL='108'
$env:BROWSER_ORIGIN='http://127.0.0.1:19510'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/rank-query'
node tools/prepareAcceptanceClient.mjs --offline
# 另一窗口使用相同环境运行 node src/main.ts
node tools/rankQueryBrowserAcceptance.cjs
# 核对归属后停服，同库重新启动，再运行
node tools/rankQueryBrowserAcceptance.cjs --cold
```

- 正常最终report：rank-query-browser-1793134341832/report.json，三项通过。各15001同区真实排序/头像/SQL只读；真实主榜鼠标进入战力榜、第二行渲染、头像12064精确同战力；第二原客户端实际20004升级40→41，30秒内榜单更新24572→24831，与落盘派生一致。
- 实际重启冷report：rank-query-browser-1793134422901/report.json，三项通过。41级与24831恢复，排序/头像/详情一致。两次页面、原包派发与资源错误均0；正常详情与冷详情截图实际查看。正常04截图早于过场结束仅灰层，未当视觉证据；工具已加截图稳定等待，冷02实际显示24831及完整第二行。
- 初期失败保留：后台标签计时节流导致收包队列未处理，工具现关闭后台节流且等待真实RankModel；未伪造监听器。随后真null.base_id已修；再后原夹具stage0上限拒绝40升级，纠正为原表stage2/外区stage4，未放松等级校验。最终正常以--resume复用纠正后的隔离夹具；新建空库无需--resume。
- 自有服务原PID9140、纠正夹具后PID13512、实际冷PID11380均核命令、创建时间、双端口与专用库后停止，端口已空闲。service01/02/03.json与原始输出仅留本机runtime-verification，不提交测试账号或数据库。

下一步检查排行榜真实膜拜入口和各榜模型缺配置处理，再按可达玩法选缺口；静态候选不等同实际业务完成。

业务99e8e83合入c475b3b后，九组排行榜/竞技场/活动/冥沼相关95通过/0失败；rank-query-merged01.log。最终补丁重复运行SHA256一致，git diff --check通过。
