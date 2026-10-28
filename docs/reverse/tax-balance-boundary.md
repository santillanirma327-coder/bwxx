# 征收铜钱余额和奖励协议边界

2026-10-28，负责人Codex，分支codex/tax-balance-boundary-20261028，起点87b9a8f。

原30702只校验本次coin为正安全整数，之后addByLabel直接相加。真实R12011.coin是uint32、17021.list.num是int32：须验证当前铜钱/完整VIP奖励可表示，失败不扣元宝、不写次数/默认模块、不提交pending，精确满额可以成功。不截断奖励、不扩大全局钱包或修改协议/原数值。

修改范围tax.ts及专用测试/原生验收。验收：正常三档/VIP总加成、余额溢出/异常存档/奖励int32、精确满额、写后失败回滚与一次重试/冷恢复；相关/全量；独立29760/29761与专库，真实原付费/免费鼠标拒绝/精确满额、真实余额/次数/弹窗协议、完整SQL和实际停服冷重启。每次开始和发布前fetch全部远端分支并核协作者增量。

基线10项3通过/7失败，实际原claim会对余额溢出/坏存档、notice int32溢出的配置仍领奖/扣费/写次数。tax.ts在原完整VIP奖励计算之后校验本次正整数<=0x7fffffff，再只read真实钱包铜钱、要求number安全非负且balance<=0xffffffff-coin，均在费用预检/原事务之前拒绝，无默认/pending落盘。精确满额不夹取、成功仍发原全奖，原事务回滚/一次重试保持。修后专项10/0，含原征收7与只读8共25/0（related.log）。正常配置全档最大奖励base669000、VIP13为2140800，远小于int32边界。统计配置首次直接对award调用map失败，改用既有parseDescriptors处理配置对象，无业务修改。

协作者新分支：本批fetch发现origin/dsh/merge-ours-20261028的7e1562d（19:38:31），新增halfGift/shuoyue/dsoSkin/stopgap、services/time.ts和index注册共6文件1528行，无直接tax.ts重叠；main仍87b9a8f。保留该分支，当前批不混入。已初读半价礼包源码，其周窗口/首次礼包免费发放明确标为无配置的本地推定，且grantByDesc/标记没有commitMutation；后续须独立审计真实规则/事务/只读/注册及客户端，不能只据覆盖数增加合并。

原生首轮tax-boundary-browser-1793188701486未通过：三页依次登录且较早页闲置后出现原网络重登提示，首次over:30702无回包，三个角色真实tax仍未建/次数1/1/1，未领奖。工具改为逐号完成原操作后关闭该页并收集原错误，避免先把三个原生会话都搁置；没有修改业务网络/心跳/时钟。确认夹具未领取后--resume沿用game01，不清库/补钱。

正常最终报告tax-boundary-browser-1793189825378三项通过：VIP13 overflow号的三个原按钮均拒绝完整加成溢出，元宝100/原次数1/1/1及tax缺失/全部角色模块SQL保持，无17021或12011。另一VIP13原付费20按钮完整增加856320，铜钱准确到4294967295、元宝80、原次数1/0/1；VIP0原免费增加133800亦准确满额、元宝0、0/1/1。真实原模型和wire余额、完整原17021数量均验，随后满额可用原按钮及已用档重放均无奖励/扣费/次数或任何SQL变化；第01/02图已实看，原顶部“大于42亿”为客户端原显示，底层实际数值仍精确uint32。所有原错误/缺资源/分发异常0。

正常3596（19:58:10）核命令/创建时间/双端口/专库日志后停止，正式环境及GM时钟未动。待全量/实际同库冷启动和合并回归。

最终完整2591项通过、0失败/取消/跳过，64.95秒（full.log）。实际停服后同库冷实例20:20:36加载game01，继续验证三号真实存档；未以重新打开浏览器代替服务重启。发布前再次fetch，协作者分支仍7e1562d，origin/main仍87b9a8f，无主线新提交。

实际同库冷报告tax-boundary-browser-1793190062404两项通过：overflow三原按钮仍无扣费/奖励/次数/默认SQL，paid/free的4294967295及元宝80/0、次数1/0/1与0/1/1真实恢复；原重拉、可用按钮和已用档重放均无12011/17021或任何SQL变化。第06冷图实看正确，原错误/缺资源/分发异常0。冷29264（20:20:35）核命令/创建时间/双端口/专库日志后停止。

复现（server目录）：
```powershell
node --test tests/taxBalanceBoundary.test.ts tests/taxQueryIsolation.test.ts tests/tax.test.ts
node --test tests/*.test.ts
$env:HTTP_PORT='29760'; $env:WS_PORT='29761'
$env:DB_FILE='data/runtime-verification/tax-balance-boundary/game01.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29760'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/tax-balance-boundary/client01'
$env:LOG_DIR='data/runtime-verification/tax-balance-boundary/logs'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/tax-balance-boundary'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端同环境
node tools/prepareAcceptanceClient.mjs
node tools/taxBalanceBrowserAcceptance.cjs
# 只有未领取的失败存档可--resume，完成存档勿重跑正常；核归属后真停服同库重启：
node tools/taxBalanceBrowserAcceptance.cjs --cold
```

下一批优先审协作者7e1562d：保留原提交/分支，独立核halfGift规则和经济事务、shuoyue抽奖/商店保存失败、dsoSkin状态与stopgap真实协议归属/只读/时区；确认后再合入，不以注册覆盖数增加代表可玩。

发布：业务189f039、合入811efa5；合并后相关25/0（merged.log，0.71秒）。下一批协作者审查不改写本批验证所对应的模块集合。
