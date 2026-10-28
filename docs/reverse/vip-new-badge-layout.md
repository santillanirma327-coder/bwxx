# VIP“新”标签在布局完成后定位

2026-10-28，负责人Codex，分支codex/vip-new-badge-layout-20261028，起点5226e30。

原生基线vip-badge-browser-1793179361695第02图实看“征收额外铜钱加成+20%”尾部被“新”盖住。实际文字textWidth218.515625、x33，而标签x225.55859375，间距为-25.95703125；该标签沿用了上一页“日常副本购买次数+1”的187.55859375宽度。其它当轮场景原预览验收通过，不能据此声称无视觉问题。

仅在原VipUi.timeFunc中先validateNow完成EUI当前标签布局，再测量textWidth、按原5像素间距定位、最后显示。保持原富文本、配置logo、动画、任务规则及计时机制。严格脚本仅替换该函数，双资产全预检后写，拒绝未知形状，重复运行字节不变。计划双端处理器回归、相关与全量、独立29740/29741专库正常原鼠标与同库真实冷启动、实际几何及截图验收。

双端真实timeFunc回归6项起点全部失败，修后6/0，另有严格形状拒绝和原函数重放/字节幂等2项，最终8/0。相关6文件58/0；完整2573/0/0跳过，89.34秒（full.log）。两端原资产均仅一行换一行，未重写其它类或换行；原VIP预览补丁也仍可幂等运行。

正常专库game02报告vip-badge-browser-1793179614046四项通过，40次预览/26个显示标签间距全部5；真实原左右鼠标、同级12401保留VIP3、原最后任务40鼠标领奖一次20元宝/真实VIP1及完整下一档VIP2、全13档双向浏览及关闭重开均验。原文字/颜色、实际宣传图纹理/官职加载、配置logo显隐、本人业务JSON和观察者全部模块SQL/好友图及零查询保留。第02/03图实看，不再遮住+20%。

正常14188（17:26:43）经命令/双端口/专库日志确认后停止，冷启动8592（19:01:46）实际重新加载game02。同库冷报告vip-badge-browser-1793185317484三项通过，33次预览/17个显示标签间距全部5，VIP1/元宝120保持，下一档2/手动3同级回复、13档边界/全档双向和重开通过；第07冷图实看无尾部遮挡，原错误/分发异常/缺资源均0。冷进程同样核归属后退役。正式9000/9001、正式库和GM时钟未动。

早期game01报告1793179361695用于真实缺陷基线；1793179446776是临时测量探针，虽沿旧工具冷分支命名，但当时未真实重启，不能作为冷验收证据，且其读取width已可能触发布局，不能证明validateNow前后因果。最终工具已移除探针与假冷入口，定位修复以真实重现、双端处理器及最终正常/实际冷几何验证为证。

复现（server目录，先确认端口/数据库及进程归属）：
```powershell
node --test tests/vipNewBadgeClient.test.ts tests/vipPreviewClient.test.ts tests/vipInfoIsolation.test.ts tests/vipUpgradeEconomy.test.ts tests/vipAttributeSync.test.ts tests/vipAttributes.test.ts
node --test tests/*.test.ts
node ../tools/patch_vip_new_badge_client.js
$env:HTTP_PORT='29740'; $env:WS_PORT='29741'
$env:DB_FILE='data/runtime-verification/vip-new-badge-layout/game02.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29740'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/vip-new-badge-layout/client02'
$env:LOG_DIR='data/runtime-verification/vip-new-badge-layout/logs02'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/vip-new-badge-layout'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端同环境
node tools/prepareAcceptanceClient.mjs
node tools/vipNewBadgeBrowserAcceptance.cjs
# 正常需新专库；完成存档不要重跑正常分支。核归属后实际同库停服重启：
node tools/vipNewBadgeBrowserAcceptance.cjs --cold
```

协作：本批提交和合并前重新fetch，当前远端main5226e30；关注协作者新增远端提交及重叠文件，保留既有历史分支，不以分支未合入就自动全量合并。下一批审查征收30701是否因status/taxSave产生真实默认，及拒绝30702是否会提交pending或遗留默认；先用真实协议和SQL复现，不改有效征收时段/资格/VIP加成。

发布：业务6c0f5b4、合入b172f77，合并后相关58/0（merged.log，1.12秒）。发布前再次fetch确认远端无新增主线提交；本地与远端发布后引用另核。
