# 征战榜本人进度文案

2026-10-28，负责人Codex，分支codex/rank-self-progress-20261028，起点834f2d4；自动、原生正常两项与实际重启冷两项通过。

原生截图已发现本人征战详情页脚只有“征战进度：”。RankCampaginViewUi读取15001.desc，但普通排行榜一直回空串；已有self_rank/self_val1正确。范围：按本人实际已评分行填征战desc，保留其他榜既有描述、排名/分页/只读和缓存策略。预计rank.ts、rankQuery测试、原生工具参数扩展；独立19540/19541和runtime-verification/rank-self-progress/game01.db/client01验证真实非榜首本人页脚与实际重启冷恢复。

## 修复与自动验证

只为征战3从本人的scored行取现有desc，来源与self_val1/self_rank相同、在截分页前计算；本人不在评分列表则维持空串，其他普通榜desc保持原口径。不改客户端或进度定义、不借用榜首或当前页角色的值。

server目录：

```powershell
node --test tests/rankQuery.test.ts tests/rankWorship.test.ts tests/trialRanking.test.ts tests/crossRank.test.ts
node --test tests/*.test.ts
```

新增3项起点2失败/1通过，修后新增3/0、rankQuery12/0、相关34/0。覆盖本人非榜首/第1、2、99页、在线未保存12→15即时更新、SQL/脏状态不变、本人无评分与其他榜兼容。完整2339通过/0失败/0跳过64.07秒，证据server/data/runtime-verification/rank-self-progress-baseline01.log、rank-self-progress-focused01.log、rank-self-progress-full01.log。

## 原生步骤

复用rankDetailBrowserAcceptance.cjs但--self-progress强制单独19540/19541与rank-self-progress专库；默认原十榜路径和19530/19531不变。

```powershell
$env:HTTP_PORT='19540'; $env:WS_PORT='19541'
$env:DB_FILE='data/runtime-verification/rank-self-progress/game01.db'
$env:GAME_WEB_ROOT='../client'; $env:GAME_OVERRIDE_ROOT='data/runtime-verification/rank-self-progress/client01'
$env:LOG_DIR='data/runtime-verification/rank-self-progress/logs'; $env:WORLD_LEVEL='108'
$env:BROWSER_ORIGIN='http://127.0.0.1:19540'; $env:ACCEPTANCE_OUTPUT='data/runtime-verification/rank-self-progress'
node tools/prepareAcceptanceClient.mjs --offline
# 另一窗口相同环境 node src/main.ts，再核路由
node tools/prepareAcceptanceClient.mjs
node tools/rankDetailBrowserAcceptance.cjs --self-progress
# 核归属停服，同库重启
node tools/rankDetailBrowserAcceptance.cjs --self-progress --cold
```

正常两项rank-detail-browser-1793137228062/report.json：实际主榜横幅鼠标进入征战详情，榜首2关/本人1关排名2、完整第二行与本人页脚“征战进度：1关”，原头像鼠标精确12064。控制器分别查仅榜首页1、仅本人页2、空页99，页脚仍本人1关；目标SQL与军团不变，页面/派发/资源错误0。详情与分页截图已实际查看。

分页截图同时暴露原列表将第二人重复追加、空页未清理旧行；这属于客户端刷新生命周期缺陷，与此次服务端desc不同，下一批单独复现修复，不把页脚通过宣称为动态列表完成。

实际同库重启冷rank-detail-browser-1793137465911/report.json两项通过，页脚/排名/原头像及分页描述恢复，目标SQL不变；页面/派发/资源错误0，冷详情截图实际查看。自有PID5732和冷PID3084核命令/创建时间/双端口/专库后停止，端口空闲，正式环境与时钟未动。

业务abf09a5合入712f695，合并后十组相关142通过/0失败，rank-self-progress-merged01.log。没有新增协议，585处理器/0重复保持。
