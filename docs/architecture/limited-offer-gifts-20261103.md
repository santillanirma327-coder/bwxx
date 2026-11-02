# 限时好礼：16个原生元宝商品

基线76a8891，实施分支codex/limited-offer-gifts-20261103，沿用[接入前审查](../reverse/single-offer-gifts-audit-20261103.md)。本批接charge.type14的1401～1416，不包含存在历史价格差异的神器1501。

## 原规则与实现

- activity.type10共435期，activity_id1001～1008，原规则单行包含SKU、原价值、实际价、限购、奖励ID；全部实际价与charge_data.price吻合。原限购1/2/3，整场等级条件空/140/175，入口空/1/2/3。
- 全部2019～2021原绝对期次，不重开为2026活动。同活动ID或同SKU时间重叠的配置拒绝。每期独立限购，午夜不清零，下一原期可以购买；游戏日期早于已有记录拒绝。
- 新19035查询及19038次数通知接入原19002目录。查询只投影，不建档，不提交无关pending。原价×10元宝在12302原Player事务中先足额扣费，再发全部原奖励，包括返元宝；次数、钱包和背包同事务提交，通知与弹窗均在提交后发出。不新增现金、VIP付费、充值天数或月卡进度。
- limitedOfferGifts version1保存所有期次start/end/bought及合法metadata。SQL和pending独立校验，次数取较大值合并；Repo验证器禁止后台、退出和无关事务以旧合法缓存降低持久次数。坏JSON、坏期次、坏次数、溢出、拒绝和部分SQL失败均受保护。
- 原三个容器的硬编码ID不能覆盖历史换号和同入口多活动。本批从真实19002目录按入口、时间和ID，将原有三个页面槽关联真实活动，保留原controller和真实鼠标链路；三个入口分别使用槽7/18/15、5/16/22、7/15/11，空入口兼容为1。全部页签复用原限时好礼皮肤，原价值和实际价均显示元宝，切页清旧英雄模型。补丁tools/patch_limited_offer_client.cjs可幂等运行并从基线重生成相同客户端。

21期有原hero/skin/record元数据，非零英雄皮肤均有原配置关联，20期record为正。video_data是战报筛选配置，不是静态演示战报实体；现有battle_record是动态玩家记录，不能拿偶然相同ID冒充原演示。本批保留原配置，19035的record_id返回0，原页面隐藏查看战报按钮，英雄和皮肤照原配置展示。静态演示战报恢复仍是明确限制。

## 验收证据

证据均位于忽略的server/data/runtime-verification目录。运行时HEAD为76a8891，工作树已含本批未提交代码；该hash仅标识基线，不能冒充下述实现的提交版本。本批实现现提交为683f8e6；合并与发布及合并后验证另补。

| 范围 | 实际结果 | 日志或报告 |
|---|---|---|
| 已发布基线 | 17份SQLite安全拒绝，SQL/cache/pending不变，19035/19076未注册 | single-offer-gifts/audit-1793642842073/report.json；single-offer-gifts-published-baseline.log |
| 专项失败基线 | 57项中8通过/49失败 | limited-offer-tests-before.log |
| 最终相关 | 550通过/0失败，40636.1891ms | limited-offer-related-final.log |
| 完整回归 | 4396通过/0失败，416039.2483ms | limited-offer-full01.log |
| 全期真实SQLite | 435期，537次购买成功、435次超限拒绝，独立descriptor总账和真实关闭重开一致 | limited-offer-gifts/audit-1793643305117/report.json；limited-offer-catalog02.log |
| 最终原客户端 | 正常3组/真正同库停服重启2组通过；29次真鼠标购买、16SKU、28期、30次页面检查 | limited-offer-native09.log；下列最终目录 |
| 原元宝商品回归 | 正常4组/真正同库重启2组，普通充值、两凭证、特权、成长基金，页面/资源错误0 | gold-products/optimization-1793644156820；limited-offer-gold-regression.log |

最终原生目录：server/data/runtime-verification/limited-offer-gifts/optimization-1793644567613，正常报告offers-browser-1793644569113/report.json，冷恢复报告offers-browser-1793644639929/report.json。覆盖三个入口、各三个同时期槽、1001～1008、原英雄/皮肤及hero0元数据、完整奖励弹窗、精确元宝差额、次数刷新和end+1关闭；两阶段页面/资源错误0，验收时钟均恢复。真正停服后原SQLite重启，所有期次次数、钱包、背包、充值与福利精确匹配，最后原页面恢复2/2已购且拒重。

已实际查看最终1021007英雄页及cold-native截图：四个奖励图标均已显示，元宝价格及2/2已购买可见；英雄页含前次拒重提示淡覆盖及原聊天浮钮，不能声称无遮挡全页面视觉验收。native09额外等所有奖励texture加载后截图。

过程失败不计通过：首轮专项56/1为测试误把base_id54普通道具当资源，按原resourceLabelOfItem纠正断言；一次误从仓库根运行专项因配置目录失败。catalog01是工具BigInt报告序列化错误；native01报告序列化/清理、native02隔离端口占用、native03～05 Egret目录尚未分发、native06并发19035匹配问题均已修工具后重跑，未改业务迁就断言。native07、08通过后，native09补截图纹理等待再完整复验。全量后客户端仅补页签皮肤和验收等待，服务业务未变。

在server目录可复现专项node --test --test-concurrency=1 tests/limitedOfferGifts.test.ts；全期工具node tools/verifyLimitedOfferGifts.cjs；原生node tools/runOptimizationAcceptance.cjs --limited-offer-gifts；原元宝回归同入口--gold-products；完整node --test --test-concurrency=1 tests/*.test.ts。

## 后续与运行约束

业务提交683f8e6，验收文档0a55913，主线合并492bf631add38b56548805ecb4bbcc6cdf641dc2；合并树与实施分支完全一致。合并后相关550通过/0失败，31584.5443ms，日志server/data/runtime-verification/limited-offer-merged.log。随后发布主线与实施分支，继续神器特惠精确期次定价。

当前292商品=普通充值12+已接元宝186+待接94，待接为1301/1302/1305三凭证及91其他；路由计数不代表当前历史活动已开放。神器1501的76期中43期rules价328、当前charge价128，33期吻合，继续关闭并核精确期次定价，不少扣2000元宝、不全局改价。1301/1305缺原逐级奖励，1302需真实段位赛，不能以DragonArena替代。

全部测试及浏览器验收共享CPU affinity3、Idle，隔离SQLite和端口；最终自建20320/20321已无监听。正式9000/9001、正式玩家数据和已有备份未动，长期稳定性测试暂缓。持续目标active，发布后继续下一明确缺口。
