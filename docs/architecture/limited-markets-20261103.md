# 限时商市与奇珍宝阁：27个原生元宝商品

基线`9ae4853`，分支`codex/limited-markets-implementation-20261103`。沿用[接入前审查](../reverse/limited-markets-audit-20261103.md)及持续开发计划，实现charge.type12/21共27个商品。

## 原规则和兼容边界

| 商品族 | 原活动 | 原协议 | 期数 | SKU/奖励组合 |
|---|---|---|---:|---:|
| 限时商市 | activity.type8，801～804 | 19031/19032 | 87 | 678 |
| 奇珍宝阁 | activity.type39，3901～3903 | 19301/19302 | 52 | 297 |

三字段规则为`{SKU,限购,奖励ID}`，四字段增加奖励ID前的商品最低等级。额外字段实际只有1/125/140；原客户端接收服务端筛选后的列表，无法直接证明旧服如何解释该字段。本批采用保守的最低等级兼容解释，同时检查整场condition.lev，不将125误当次数或奖励编号。

原限购实际包含1/3/6/8/9/18，按唯一期次保存，不按日重置。type8的早期期次确实含当前charge.type21的1208～1212，购买按正在开放的精确期次/SKU/奖励匹配，两族同时开放互不串货；同SKU同时属于两族的异常配置拒绝购买。

139期均为2019～2021年的原绝对时间，各族内部无重叠。最后结束于2021-05-05 23:59:59（UTC+8），当前真实日期仍关闭，没有增加周期或重开规则。原价×10元宝先足额付款，再发全部原奖励，包括返元宝；商品不增加现金金额、VIP付费进度、充值天数或额外月卡进度。

## 实现和原客户端

- `limitedMarkets`独立保存每期起止时间、精确SKU购买次数及原metadata；SQL与pending分别校验，合法次数按较大值保留，坏JSON/坏期次/坏次数不会被正常缓存覆盖。
- 新注册19031/19301，返回原完整good_list、总限购及剩余次数；19002与购买使用相同资格，查询不创建存档，不修复日期，也不提交无关pending。目录里原本会建默认档的其他资格函数改为脱离真实玩家的预览。
- 12302沿用原Player事务，扣费、全部奖励和次数一同保存；19032/19302只在提交后推送。拒绝、资源/道具溢出和部分SQL失败完整回滚，无提前成功或弹窗。
- Repo验证器增加可选的上一份持久值参数，既有验证器行为保持；商市使用它禁止后台保存、退出保存或无关事务减少持久购买次数。旧缓存可以保留待保存数据，下一次合法购买合并次数后重试成功。
- 原`getAcModel`无法识别空entrance，旧空值兼容投到SwingGift入口1；其余1/2/3保留。部分期次801转到入口2，而原页面硬编码802，原生页面现从19002唯一有效商品族记录选真实ID；另补3903的目录查询分发。未伪造活动缓存。
- 支付按钮复用既有元宝适配。新补丁`tools/patch_limited_markets_client.cjs`可重复运行，只修原页面活动ID选择与3903分发。

## 验收证据

- 初始48项专项旧版6通过/42失败，见`server/data/runtime-verification/limited-markets-tests-before.log`；扩展后专项66/0，覆盖所有27SKU、三/四字段、125/140、全活动等级、历史归属、同时开放、跨期/午夜、坏SQL/pending、缓存遮蔽、后台退回、错误配置、拒绝及部分失败、溢出与冷读，见`limited-markets-directory-final02.log（专项66项加目录/朔月共124/0）`。
- `verifyLimitedMarkets.cjs`在真实磁盘SQLite逐139期/975个精确奖励组合购买到各自原限购，总共3806次成功12302、975次超限拒绝；最终钱包、背包与独立原descriptor总账一致，无现金充值进度。真实关闭重开SQLite后所有期次及账本一致。最终报告`server/data/runtime-verification/limited-markets/audit-1793641234524/report.json`，日志`limited-markets-catalog02.log`。
- 原客户端最终正常3组/真正停服同库重启2组通过，27SKU均实际鼠标点击，覆盖六期1001001/1030009/1031013/1033012/1087013/1087012，含空/1/2入口、跨容器活动编号、完整弹窗、精确元宝差额、次数刷新、一限购拒重与最终end+1关闭。最终目录`server/data/runtime-verification/limited-markets/optimization-1793642109770`，日志`limited-markets-native03.log`。
- 原生正常与冷恢复的页面错误和失败资源均0，均恢复隔离游戏时钟。历史验证用隔离GM时间及真实10010心跳，不改系统或正式服务器时间。
- 已实际查看1201/1214/1220截图：两类原页面、元宝价格及次数可见；初期截图存在道具图标异步未显，后两张含拒重提示覆盖及原聊天浮钮，不声称无遮挡全页面视觉验收。真实协议奖励、SQL道具与完整页面资源请求已核对。
- 最终相关509/0，27950.5031ms，日志`limited-markets-related-final02.log`；目录/朔月最终124/0，3640.4293ms，日志`limited-markets-directory-final02.log`。首次全量4352/1，发现只读player属性不兼容并已修复；下一轮因新补null坏档保护而主动停止，不记通过；最终全量4355/0，396260.4247ms，日志`limited-markets-full03.log`。
- 原元宝商品正常4组/真正同库重启2组通过，页面及资源错误0，目录`server/data/runtime-verification/gold-products/optimization-1793641401123`，日志`limited-markets-gold-regression.log`；普通充值、独立凭证、特权与成长基金保留。全部自建验收端口已关闭；发布提交与合并记录另补。

业务提交`a998ded`，验收文档`5810b5c`，主线合并`6bd0676`；合并树与已验工作分支完全一致。合并后相关509/0，30139.3701ms，日志`server/data/runtime-verification/limited-markets-merged.log`。随后发布主线及实施分支，继续限时好礼type14。

复现均在server目录，后台共享CPU affinity3及Idle优先级：

```powershell
node --test --test-concurrency=1 tests/limitedMarkets.test.ts
node tools/verifyLimitedMarkets.cjs
node tools/runOptimizationAcceptance.cjs --limited-markets
node tools/runOptimizationAcceptance.cjs --gold-products
node --test --test-concurrency=1 tests/*.test.ts
node tools/auditProductPaymentCatalog.cjs
```

目录现为普通充值12、元宝商品路由170、待接入110（1301/1302/1305三凭证及107其他），共292；路由计数不代表现代日期活动已开放。1301/1305仍缺原逐级奖励依据，继续单列。后续审查限时好礼、神器特惠等完整原规则商品，持续目标active，正式9000/9001、玩家数据和已有备份不动，长期稳定性暂缓。
