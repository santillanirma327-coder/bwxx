# 神器特惠：按76期原价格元宝结算

基线3aa822d，分支codex/artifact-offers-20261103，沿[原价格审查](../reverse/artifact-offers-20261103.md)接续1501。当前charge_data.price仍128，原76期中43期rules价328、33期128。本批按当前唯一开放原期次扣3280/1280元宝，原配置、原绝对日期和全部奖励保持。

## 业务与原客户端

- activity.type26、activity_id2601～2604，原限购1/3，每期独立且午夜不重置；原80级门槛在目录、查询和服务端付款全部保持。2019～2021活动不重开到2026，end+1关闭；同SKU或同活动ID重叠拒绝，时钟早于已有记录拒绝。
- 19076返回原完整期次、商品、价值、实际价、奖励及次数，19077在提交后通知；19002与购买共用真实资格。纯查询不建档、不修复坏记录、不提交无关pending。
- 12302沿原Player事务，精确期次价先足额扣费，再发全部原奖励及返元宝，购买次数同事务持久；不增加现金金额、VIP付费、充值天数或月卡进度。只对charge.type15选原期次价，其余商品及普通充值按既有来源处理。
- artifactOffers version1保存所有原期次start/end/bought及合法metadata，SQL/pending分别校验，次数按较大值合并；后台、退出及无关保存不能以旧合法缓存降低持久限购。坏JSON、坏期次、坏经济依赖、溢出、拒绝和部分SQL失败不覆盖原数据，失败无提前通知或弹窗。
- 原三容器硬编码2601/2602/2603，但历史换号含2604及入口变动。本批从真实19002目录取各入口唯一有效神器活动，保留原页面、controller和鼠标事件。原价值及实际价均显示元宝。原公共购买余额预检改为读取有效19076的该商品期次价，无有效价格时要求刷新。原文件可由tools/patch_artifact_offer_client.cjs从基线重生成且重复运行不变。
- 全目录审查不再把1501一律写成1280元宝，标明original-active-term及1280/3280两个原期次价；292总商品中普通充值12、元宝路由187、待接93，路由计数不是当前历史活动开放证明。

## 验收记录

运行证据均在忽略目录server/data/runtime-verification；报告HEAD3aa822d仅是基线，运行工作树已含本批实现，不能把它冒充完整实现提交。业务现提交ac70af9，发布hash与合并后验证另补。

| 范围 | 结果 | 证据 |
|---|---|---|
| 实现前真实处理器专项 | 45项9通过/36失败，906.5971ms | artifact-offers-tests-before.log |
| 初步相关回归 | 242通过/0失败，4704.8846ms | artifact-offers-related01.log |
| 最终相关回归 | 594通过/0失败，43076.9911ms | artifact-offers-related-final.log |
| 完整回归 | 4440通过/0失败，435964.6153ms | artifact-offers-full01.log |
| 全76期真实SQLite | 142次成功购买、76次超限拒绝，独立原descriptor钱包/背包总账与关闭重开一致 | artifact-offers/audit-1793645332059/report.json；artifact-offers-catalog01.log |
| 原客户端最终 | 正常4组/真正同库停服重启2组通过，7期9次实际鼠标购买、三入口和四个活动ID | artifact-offers-native02.log；下列目录 |
| 原元宝商品回归 | 正常4组/真正同库重启2组通过，页面及资源错误0 | gold-products/optimization-1793645548037；artifact-offers-gold-regression.log |

最终原生目录server/data/runtime-verification/artifact-offers/optimization-1793645504516，正常offers-browser-1793645505866/report.json，冷恢复offers-browser-1793645533980/report.json。实测仅1280元宝时真鼠标不能发12302购买历史3280礼包，客户端提示需3280；补足后真实购买和全部奖励准确。覆盖最早328期、首次128期、四活动ID和三个容器，最后期买至3/3；真正停服同SQLite重启后，全部期次次数、钱包、背包、充值与福利精确一致，原页显示已购3/3并拒重。end+1服务端拒绝，客户端旧价预检也不发送购买。两阶段页面/资源错误0，验收时钟恢复。

已实际查看最早3280页与冷恢复3/3页：四奖励图标已加载，原价值和元宝价清晰；最早页有余额不足提示横幅，冷页原页签横向滚动使神器页签位于屏外，仍可见正确页面及3/3。原聊天浮钮仍在，不声称无遮挡全页面视觉验收。native01已正常3/冷2通过；native02新增不足额真实鼠标与过期余额预检后再完整通过。

复现均从server目录：专项node --test --test-concurrency=1 tests/artifactOffers.test.ts；全期node tools/verifyArtifactOffers.cjs；原生node tools/runOptimizationAcceptance.cjs --artifact-offers；原元宝回归同入口--gold-products；全量node --test --test-concurrency=1 tests/*.test.ts。

后台共享CPU affinity3、Idle，隔离SQLite与端口20330/20331；正式9000/9001、正式玩家数据及已有备份不动，长期稳定性暂缓。1301/1305仍缺原逐级奖励，1302需真实段位赛，不能以其他玩法替代；之后继续完整原规则的玉石雕琢礼、时装特惠等剩余商品。持续目标保持active。

全量和最终相关均通过；已核补丁幂等及从基线完全重生成，文档/代码无控制字符。最终自建20330/20331和元宝回归20240/20241已无监听。

业务ac70af9、文档fcd2dd4、主线合并f7e1d035cda34afa98dad29e33225e411749e693；合并树与实施分支完全一致。合并后相关594/0，33045.4347ms，日志server/data/runtime-verification/artifact-offers-merged.log。随后发布主线及实施分支，继续时装特惠及玉石雕琢礼原规则审查。
