# 限时养成、等级礼包：触发、期限与元宝结算

基线`6ad7661`，工作分支`codex/limited-gift-eligibility-20261102`，业务`f0ddc67`。本批为全商品元宝支付第二批，仅补17个type10/11商品；整体任务仍未完成。

## 规则与存档

- 原表`charge_time_limit_gift_data#1`的6个养成礼包、11个等级礼包，按精确charge_id映射商品；价格仍为原价×10元宝，完整保留原奖励，不增加任何充值进度。
- 新`limitedGifts`模块保存`version=1`、`legacyReconciled=true`及按商品编号索引的`openedAt/expiresAt/bought`。首次成功开放固定期限，过期、重复查询和重登不续期。
- 真实角色经验升级、真实武将获取与20006升星通过已有玩家事务记录开放；触发保存失败则原玩法和开放记录一起回滚。
- 旧角色首次登录按实际等级和武将星级补开已达条件档位一次。保留`recharge.gift_bought`及`limit_gift`中匹配礼包编号/商品编号的历史已购证据。
- SQL和pending独立校验；Repo注册纯存档验证器，防止坏SQL被正常缓存或saveAll覆盖。保留合法metadata、待保存数据及旧档购买证据。
- 后台flush/saveAll/顶号保存会同时核对真实旧值；已开放礼包的开启时间、截止时间和已购次数不可被暖缓存减少或改写，修复后的完整值仍可精确重试。
- 查询和购买读取时也比较真实SQL与pending；较旧pending不能遮蔽已购权益或触发重复发货。
- 每笔付款前校验开放、时间、数量、一次额度、精确商品价格和完整奖励；拒绝不建档、不扣款、不覆盖期限，不提交无关pending。

## 原客户端

- 接入已有S12305/R12305列表和R12307购买次数推送，实际购买继续使用12302；gift_id是礼包表的1..17，不是商品编号。
- 充值大厅增加“限时礼包”入口，显示原配置名称、完整奖励、服务端倒计时和元宝价格。长奖励按实际文字高度排版，已购按钮禁用且变暗。
- 动态按钮使用显式EUI皮肤，入口依实际标签栏坐标布局；真实鼠标点击打开与购买均已验。
- 查询错误只提示一次，不自动形成重试循环；退出/切换角色清理窗口、计时器和旧角色列表。
- 12310/12311仍为另一套双倍充值赠礼，未挪作养成礼包购买，也未依照旧Python参考服的错误协议实现。

## 验证

- 基线21项：20失败/1通过，确认商品关闭及缺少12305处理；本批相关366通过/0失败，9208.965ms。
- 覆盖17个SKU逐一精确发奖、真实18级升级、真实获取五星武将、真实20006升六星、旧档迁移、固定期限、拒重、批量拒绝、存盘失败完整重试、坏SQL/pending及saveAll保护。
- 原客户端正常4项、真正停服同库重启3项通过，错误和失败资源均为0；目录`server/data/runtime-verification/limited-gifts/optimization-1793627307996`。
- 正常流程以真实鼠标点击进入大厅新入口并购买五星礼包，其余16个通过原RechargeCtrl逐个购买；每个均核对完整17021配置奖励、元宝差额与现金进度不变。17个重复请求全部拒绝。
- 已实际查看养成礼包、等级礼包长奖励和重启已购截图，文字完整，价格300/680/1280等元宝，购买状态与原期限均恢复。入口截图另含批量拒绝提示，未将其称作无遮挡全大厅验收。
- 第一批商品回归原客户端正常4项、真正同库重启2项通过，日志`limited-gift-gold-regression.log`，目录`gold-products/optimization-1793627432100`。
- 本批完整4105通过/0失败/0跳过，373996.0934ms，日志`limited-gift-full.log`且stderr为空；相关366/0日志`limited-gift-related.log`，完整源码与业务f0ddc67一致。
- 2026-11-06 针对后台保存回退新增专项：真实购买后篡改pending的`bought/openedAt`被拒绝且不覆盖SQL，无关模块仍可保留；恢复原值后可完整落盘。限时礼包专项与全量回归`13602/0`通过。
- 同日补充在线暖缓存回退专项：真实SQL已购一次而pending退回零次时，查询和购买均拒绝，SQL权益保持不变。
- 六份入口及记录的491个本地Markdown链接有效；目录工具确认普通充值12、已接入商品123、剩余157，共292条。
- 所有背景验收使用隔离端口、数据库，共享至多2个逻辑核心且低优先级。特性记录e24284a，合并bc20845；合并后512通过/0失败，10191.6943ms，日志`limited-gift-merged.log`且stderr为空。运行时、客户端、工具和测试与已验特性树完全一致，随后按流程推送主线并核对远端引用。

复现入口（server目录）：

```powershell
node --test --test-concurrency=1 tests/limitedGiftEligibility.test.ts tests/clientLimitedGifts.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --limited-gifts
node tools/runOptimizationAcceptance.cjs --gold-products
node tools/auditProductPaymentCatalog.cjs
```

## 剩余工作

已接入商品路由123个，普通充值12个，仍有157个商品待补闭环。目录统计只记录路由，不能代替各商品的真实资格、奖励、原生入口及冷恢复验收。

下一批先按真实31601/31602接入16个洛阳礼包：原客户端SongliGifModel直接读取luoyang_basic；19074/2701对应activity_data中1601..1603荆州商会规则，不能将候选的协议混用带入主线。其余4种凭证和137个商品继续逐项核实、接入、验收。
