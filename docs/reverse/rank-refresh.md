# 原生排行榜列表刷新

2026-10-28，负责人Codex，分支codex/rank-refresh-20261028，起点9e0bfdd。

业务提交b49d179，合并e824392；合并后rank系列与资料/切磋相关140/0。发布入口集中更新。

上一批实际分页截图出现同一个第二名重复两行，空页仍留旧数据。五种RankFc/Arena/Campagin/EndlessTrail/Guild详情的15001处理器排队addItem而未清理旧listCollection；RankRunningMan用listCol.source整体替换可作对照。范围：匹配本榜包时替换列表，保持最新队列、其他榜包不清屏，保留分数/个人页脚/缺模型保护；不改服务端数据。新增双端VM、严格局部幂等补丁、原生工具--refresh模式；独立19550/19551与runtime-verification/rank-refresh/game01.db/client01验正常/实际冷重启。

## 修改与回归

- 双客户端仅在五视图匹配本榜类型的分支先调用listCollection.removeAll()。随后原m_waitShowData整体赋值继续接管最新待渲染队列；不修改tick节奏、排序、榜首、页脚或RunningMan原整体替换逻辑。
- tools/patch_rank_refresh_client.js对两个文件预检完整作用域与唯一原处理器后再写，重复执行SHA256不变；仅清理本次触及行尾空白。旧缺模型专项补全真实列表stub。
- server/tests/rankRefreshClient.test.ts新增36项：双文件六视图的重复重拉、已有行与未完队列被新包替换、其他榜包隔离及同榜空页清理。起点6通过/30失败，修后36/0；原缺模型48/0，合计84/0。
- 从server运行node --test tests/*.test.ts：2375通过/0失败/0跳过，71.18秒，证据data/runtime-verification/rank-refresh-full01.log。静态审计仍585处理器/0重复、184候选、409发送表未注册，交付检查210/0；未把候选当新增需求或全游戏完成。

## 原生证据

命令在server目录执行，环境WS_PORT=19551、BROWSER_ORIGIN=http://127.0.0.1:19550、DB_FILE=data/runtime-verification/rank-refresh/game01.db、GAME_OVERRIDE_ROOT=data/runtime-verification/rank-refresh/client01、ACCEPTANCE_OUTPUT=data/runtime-verification/rank-refresh；服务HTTP_PORT=19550、GAME_WEB_ROOT=../client、LOG_DIR为本任务logs、WORLD_LEVEL=108。先prepareAcceptanceClient.mjs核独立HTTP资产路由，浏览器另核WebSocket端口。

- 修前node tools/rankDetailBrowserAcceptance.cjs --refresh真实失败：征战榜第一次重拉剩余行2而非1。rank-detail-browser-1793138155166/report.json及failure.png留在上述独立输出目录，实际查看图片确认同一第二名重复两行，并非假造派发异常。
- 修后同夹具node tools/rankDetailBrowserAcceptance.cjs --refresh --resume正常六项通过：征战3、试炼5、军团6、竞技场7、战力2及塔4对照。三次全页、连续全页/仅榜首、仅本人第二页、空99页、恢复全页均核精确行数；真实榜首身份/分数、五个原头像鼠标12064和目标SQL/军团不变。rank-detail-browser-1793138211554/report.json；页面、派发、资源错误均0。已实看征战空页与军团恢复截图。
- 实际停服同库重启后node tools/rankDetailBrowserAcceptance.cjs --refresh --cold六项通过，证据rank-detail-browser-1793138354051/report.json，页面/派发/资源错误0；已实看冷战力榜恢复图，真实榜首24572、本人20468且只一行。
- 空页保留原榜首横幅是原有独立榜首显示，本批验收列表刷新，不宣称无榜数据时横幅生命周期已完成，也不虚构缺失人物模型。军团原视图没有头像入口，未新增。

正常服务PID6932和冷服务PID18488均按命令/创建时间/双端口/专库日志核实后停止，端口已释放。PowerShell读取归属JSON需ConvertFrom-Json -DateKind String，避免自动解析时间造成误判。正式9000/9001、正式存档和GM时钟均未动。修后相关五文件104/0。
