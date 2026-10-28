# VIP自动升级及手动翻页的完整预览刷新

2026-10-28，负责人Codex，分支codex/vip-preview-refresh-20261028，起点5ae435f。

原生基线已在上一批vip-attributes-browser-1793172193968/02-original-last-task-upgraded.png实看：最后任务自动升级后真实徽章VIP1/战力61429、上方下一档VIP2和部分文字已变，但宣传图片/官职仍VIP1/屯长；同批显式激活first_request=true则正确VIP2/令史。原VipUi.scmd12401Handler每次都重置select_vip_lev和数字/officeDescLab，却只在first_request为true时更新宣传图、官职图和其余文案；手动翻页btnClick也未更新数字。源码证据在reference/third-party/main.beautified.js:74720～74840，仅定位既有代码，不改历史参考文件。

任务范围：只在原VipUi局部修复。真实权威vip_lv变化或首次打开时完整显示下一档，最高13不取14资源；同级回复仅更新本档任务，保留合法手动浏览档位及全部对应文案/图片、避免重复动画；原左右按钮同步数字标题。保留原任务/激活/当前等级规则及已有SQL行为。

双端真实原处理器VM16项基线6通过/10失败（baseline.log），修后16/0：首次、自动升级、同级重拉无重复资源/动画、左右翻页、同级任务回复保留浏览、新等级重置下一档、最高档、显式激活/新视图。另补严格补丁拒绝/混合形状和双端字节幂等2项。

补丁tools/patch_vip_preview_client.js严格限定VipUi类和五个原表达式，完整原型或完整已补形状才接受；两个受版本控制JS全部预检后才写，不改其它类/资源。引用局部变量只在原响应处理函数内，销毁仍沿原first_request和select_vip_lev清理；无额外持久状态。

验收要求：最终专项/相关/全量；独立29720/29721、runtime-verification/vip-preview-refresh专库/客户端/日志，真实最后任务按钮自动升级、左右鼠标及同级真实12401重拉、下一档资源和原官职实际截图、最高档和同库真实冷重启；记录观察号完整SQL/关系图及业务资产不因浏览而变化。正式环境/GM时钟不改。

补最高档早退：原13档处理在bestLevImg分支提前return，first_request未清；同级回复会重置手动12档。双端再加2项先失败（baseline-max-browse.log中18过/2败），补在原早退分支完成初始化，无14档资源。最终专项20项（18场景+2补丁检查），相关49项通过；完整2556项通过、0失败/跳过，138.80秒（full02.log），之前full01的2554项不冒充最终。

原生工具首两轮报告vip-preview-browser-1793172952623和1793173141465在初始预览处超时，实看VIP1/3/4任务已正确显示；诊断确认实际Egret textFlow给无样式片段加style:{}，原工具直接JSON比未规范化的HtmlUtil数组，文案及颜色均相同。工具仅规范空style，保留全部文字/样式比对、图片实际texture身份、office图纹理/加载路径、隐藏分组及动画就绪检查，不忽略任何数值或颜色。未发生领奖，可使用--resume继续同一真实存档。第三轮1793173370361在登录阶段Edge进程关闭，保留原错误，未当成功；全量测试已结束后再原存档重试。

整理第5处局部补丁时曾混入源文件换行格式差异；已按HEAD原始字节重建本任务两个资产，再由同一严格脚本重放全部修改，保留其它类和现有补丁。最终git diff --numstat每端仅一行换一行，diff --check通过，不提交无关格式差异。

最终game01正常三项通过，报告vip-preview-browser-1793173466644。先前所有失败都发生在领奖前，真实角色仍VIP0/最后一任务未领，故--resume重新完整走鼠标流程，没有重置数据库或补发奖励凑结果。第02图手动VIP3/3⁄4进度及同级真实12401保留；第03图原最后任务鼠标后当前VIP1/FC61429/元宝120，而预览VIP2/令史/完整宣传文字和图片一致；第04图升级后再次双向浏览/同级查询，第05最高13无14资源，全部实际截图已查看。原图texture逐级与RES目标资源相同、官职加载路径/真实纹理就绪、富文本所有文本和样式比对、动画结束均验。观察者零11801主动请求且所有模块SQL/关系图不变，翻页重拉前后本人主表/钱包/充值业务JSON也完全不变。

此前17696（15:35:39）/正常24144（15:42:36）均核命令/双端口/专库后停服，再实际同库冷重启。正式9000/9001、正式库及GM时钟未动。

复现（在server目录）：
```powershell
node --test tests/vipPreviewClient.test.ts tests/vipUpgradeEconomy.test.ts tests/vipAttributes.test.ts tests/vipAttributeSync.test.ts tests/titleRefreshClient.test.ts
node --test tests/*.test.ts
node ../tools/patch_vip_preview_client.js
$env:HTTP_PORT='29720'; $env:WS_PORT='29721'
$env:DB_FILE='data/runtime-verification/vip-preview-refresh/game01.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29720'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/vip-preview-refresh/client01'
$env:LOG_DIR='data/runtime-verification/vip-preview-refresh/logs'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/vip-preview-refresh'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端保持同环境
node tools/prepareAcceptanceClient.mjs
node tools/vipPreviewBrowserAcceptance.cjs
# 仅尚未领奖的失败存档可--resume；完成存档要新建专用库重新跑正常流程
# 核进程/端口/专库归属，实际同库停服重启后
node tools/vipPreviewBrowserAcceptance.cjs --cold
```
下一批审查原12401读取：onVipInfo仍在真实Player上getRechargeSave/syncAchLev，vipTaskValue还可能初始化hangup/hero等默认；只读原面板是否会弄脏存档需复现。保留合法升级事务/当前档已领省略与原真实进度，不按静态协议缺口加空回复。

实际同库冷重启两项通过，报告vip-preview-browser-1793174176864，原VIP1→预览VIP2、手动VIP3同级真实重拉后保留，以及VIP13→12→13资源均验。第06/07截图已实看，业务存档/奖励120元宝保持，无重复升级。原错误/缺资源/分发异常均0，格式修正后当前实际资产又跑相关49项通过。冷进程归属核对后退役。

发布版本：业务e441432，合入032f3aa；合并后5文件相关49项通过、0失败/跳过（merged.log，1.10秒）。冷26868（15:56:06）核命令/双端口/日志专库后已停。冷7截图小“新”贴纸偶有局部重叠，本批确保档位/资源/原文值一致，原timeFunc测量/贴纸布局另核，不声称整屏无布局缺陷。
