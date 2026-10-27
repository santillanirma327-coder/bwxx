# 原生排行榜详情缺模型保护

2026-10-28，负责人Codex，分支codex/rank-detail-figures-20261028，起点44e0da2；双端专项48/0、完整2336/0、原生正常十项及实际重启冷十项通过。

征战、守卫荆州、过关斩将（含困难与四国）、军团、竞技场五种原生详情仍对figure0/未知配置读取null.base_id。范围：只补原setHeroModel缺配置时清旧动画后继续，保留已有战力榜保护及有效模型资源/缩放；不改排序/分数/存档，不虚构模型。预计幂等patch_rank_figure_client.js、双客户端、五视图VM和专用原生工具。用独立19530/19531、runtime-verification/rank-detail/game01.db/client01复现及正常/重启冷验证；正式环境和时钟不动。

## 实施与自动验证

原有补丁扩展为六个明确视图（含已修战力榜）逐段定位，双文件全部预检后才写；未知配置只清理本视图旧动画，有效资源/stand/缩放及复用逻辑保持。再次运行SHA256一致，git diff --check通过。

server目录：

```powershell
node --test tests/rankDetailFiguresClient.test.ts tests/rankFigureClient.test.ts
node --test tests/*.test.ts
node ../tools/patch_rank_figure_client.js
```

新增双端五视图40项在起点20通过/20失败，全部缺配置/后续行中断，其余有效模型保持通过；修后40/0，连既有战力榜共48/0。完整2336通过/0失败/0跳过，67.31秒，证据server/data/runtime-verification/rank-detail-baseline01.log、rank-detail-focused01.log、rank-detail-full01.log。服务端业务未修改。

## 原生路径与证据

HTTP19530/WS19531、rank-detail/game01.db/client01/logs，WORLD_LEVEL108。专用新库真实两角色、两军团、挂机/竞技场/普通困难/试炼/四国存档，双方figure0。新库可直接运行；复用夹具使用--resume，实际服务重启后--cold：

```powershell
$env:HTTP_PORT='19530'; $env:WS_PORT='19531'
$env:DB_FILE='data/runtime-verification/rank-detail/game01.db'
$env:GAME_WEB_ROOT='../client'; $env:GAME_OVERRIDE_ROOT='data/runtime-verification/rank-detail/client01'
$env:LOG_DIR='data/runtime-verification/rank-detail/logs'; $env:WORLD_LEVEL='108'
$env:BROWSER_ORIGIN='http://127.0.0.1:19530'; $env:ACCEPTANCE_OUTPUT='data/runtime-verification/rank-detail'
node tools/prepareAcceptanceClient.mjs --offline
# 另一窗口相同环境启动 node src/main.ts，再核实际路由
node tools/prepareAcceptanceClient.mjs
node tools/rankDetailBrowserAcceptance.cjs
# 核归属停服，同库重启
node tools/rankDetailBrowserAcceptance.cjs --cold
```

- 原生真实失败rank-detail-browser-1793135989680/report.json：实际鼠标征战详情有榜首却无第二行，两次null.base_id派发异常，failure.png已实际查看。
- 正常最终rank-detail-browser-1793136439426/report.json十项：3征战/5守卫荆州/6军团/7竞技场/4普通塔/25困难塔/21～24四国。四种主榜详情实际鼠标点横幅（含滚动原列表）；竞技场及额外共用塔类型通过原控制器/原15001切换，未假称所有入口均鼠标。各榜精确真实榜首/分数/第二行/目标SQL与军团不变；九种带头像详情实际点击头像精确12064，军团原版没有头像、不虚构入口。
- 页面/资源/派发错误0。正常征战、军团、普通塔截图已实际查看：第二行真实显示；没有皮肤时舞台仍无角色模型，此批仅恢复列表/信息与头像交互。
- 早期工具错误repo.loadGuild已改实际allGuilds；滚动偏移曾点到标签或底部背包，已按原首组相对位置定位；空modelGroup非头像点击区，已改原HeadSlot的item/cp9。这些工具失败均未归因于业务或当通过。

截图另发现征战本人进度仅显示“征战进度：”，原15001.desc为空，作为下一独立修复，不混入本批模型补丁。

实际重启冷rank-detail-browser-1793136631109/report.json十项全部通过，页面/派发/资源错误0。冷守卫荆州、竞技场、群雄之路截图也已实际查看；五种视图及共用塔均显示真实第二行。自有原PID15112、冷PID1396已核创建时间/命令/双端口/专库后停止，端口空闲，正式环境未动。仍585处理器/0重复、184静态候选、409发送表未注册。

业务20fd79e合入af9d6f3，合并后十组相关139通过/0失败，证据rank-detail-merged01.log。
