# 时装特惠与玉石雕琢礼：48期原生元宝闭环

基线a0014ec，分支codex/fashion-jade-offers-20261103，沿[原规则审查](../reverse/fashion-jade-offers-20261103.md)接charge.type18的1701和type23的2301。时装type30共47期，玉石type41共1期，全部原实际价198元、限购1和完整原奖励保留，元宝先足额1980再发货及返元宝。

## 原规则与实现

- 原活动ID为时装3001～3003、玉石4101，均2019～2021历史绝对时间，不改成现代循环。每期独立限购、午夜不清零；同活动ID或SKU重叠拒绝，时钟早于已有记录拒绝。原空入口兼容1，其他1/2/3保留。
- 玉石原19091客户端的125级门槛在目录、查询及付款保持；时装无额外等级门槛。19083/19084和19091/19092返回原协议字段，纯查询不建档、不修复坏记录、不提交无关pending；19002和付款共用资格。
- fashionJadeOffers version1保存所有期次start/end/bought及合法metadata。SQL/pending独立校验，合法次数按较大值保留；后台、退出和无关事务禁止旧缓存减少已有持久次数。坏JSON、坏期次/次数/经济依赖、拒绝、道具溢出及部分保存失败完整回滚。成功次数通知与全部奖励弹窗在提交后发送。
- 原12302 Player事务先扣全价，再发全部原descriptor奖励及记录次数，不增加现金、VIP付费、充值天数或月卡进度。元宝返还与原全价相同仍要求先有足额余额；钱包uint32上限时先扣后返准确守恒。
- 32期非零英雄/皮肤全部匹配hero_skin_data#skin；保留真实英雄、原皮肤及属性文案。46期正record缺原静态演示战报实体，19083返回record_id0隐藏原按钮，不把动态玩家战报同ID冒充。英雄0切页清除前次模型及属性文案。
- 原时装容器硬编码活动ID，现由真实19002目录关联当前唯一时装活动，三个原页槽6/12/6继续使用原controller。玉石目录4101/4102原错发19301改19091；原中秋页槽20有页面与按钮事件却从不加入列表，现仅在真实4101开放且125级时加入原tabBtn20。原价值和按钮均元宝展示。补丁tools/patch_fashion_jade_client.cjs幂等且可从基线重生成。

## 实际验证

证据位于忽略目录server/data/runtime-verification，报告HEADa0014ec为基线，工作树已含本批尚未提交实现，不能把该hash当完整实现版本；业务现提交6841aae，合并后验证另补。

| 范围 | 结果 | 证据 |
|---|---|---|
| 实现前磁盘SQLite审查 | 2SKU安全拒绝、SQL/cache/pending不变，原查询均未注册 | fashion-jade-offers/audit-1793646151032/report.json；fashion-jade-offers-before.log |
| 专项失败基线 | 41项7通过/34失败，972.6711ms | fashion-jade-offers-tests-before.log |
| 初步相关 | 281通过/0失败，6027.1611ms | fashion-jade-offers-related02.log |
| 最终相关 | 633通过/0失败，53550.3352ms | fashion-jade-offers-related-final.log |
| 完整回归 | 4479通过/0失败，420761.3375ms | fashion-jade-offers-full01.log |
| 全48期真实磁盘购买 | 48次成功及48次超限拒绝，原descriptor独立总账、钱包、背包、充值状态及SQLite关闭重开一致 | fashion-jade-offers/audit-1793646625944/report.json；fashion-jade-offers-catalog01.log |
| 最终原客户端 | 正常3组/真正同库停服重启2组通过；7期7次真鼠标，两个SKU、三个入口、四活动ID及skin1/2/hero0 | fashion-jade-offers-native02.log；下列最终目录 |
| 原元宝商品回归 | 正常4组/真正同库重启2组通过，页面及资源错误0 | gold-products/optimization-1793647087418；fashion-jade-offers-gold-regression.log |

最终原生目录server/data/runtime-verification/fashion-jade-offers/optimization-1793646952873，正常offers-browser-1793646954597/report.json、冷恢复offers-browser-1793646984770/report.json。包括玉石原页槽20确实在真实按钮列表、完整3奖励，时装完整4奖励；元宝差额、完整弹窗、每期1/1拒重、end+1全部关闭。真正停服同SQLite重启后，全部期次次数与钱包/背包/充值/福利精确一致，原最后页面恢复已购1/1。页面及资源错误0，两阶段时钟均恢复。

已实际查看玉石页、skin2英雄页及冷恢复页：奖励图标全部可见，元宝价和1/1状态可见；英雄页原模型与皮肤属性文案对应，hero0属性与模型已清。玉石及英雄页含前次拒重提示，原聊天浮钮仍在，横向页签有部分在屏外，不声称无遮挡全页面视觉验收。native01正常3/冷2通过后，native02增加无英雄属性清理断言再通过。

首轮相关280/1是测试误假设原奖励含非元宝资源，未改业务迁就测试；按真实原奖改验钱包上限守恒，普通道具溢出回滚保留，相关281/0。专项、全期及原生均从server目录运行；后台共用affinity3、Idle，隔离SQLite/20340/20341，不动正式9000/9001、正式玩家数据与已有备份，长期稳定性暂缓。

复现入口：node --test --test-concurrency=1 tests/fashionJadeOffers.test.ts；node tools/verifyFashionJadeOffers.cjs；node tools/runOptimizationAcceptance.cjs --fashion-jade-offers；原元宝回归同入口--gold-products；全量node --test --test-concurrency=1 tests/*.test.ts。

当前292总商品=普通充值12+元宝路由189+待接91，路由数不代表历史活动在当前日期开放。1301/1305缺原逐级奖励、1302需真实段位赛继续单列，剩余88其他商品继续按原面板和配置核实。持续目标active。

业务6841aae、文档4a8d329、主线合并533c91e8cfe8dd908a5b6689295eb14b58233260；合并树与实施分支一致。合并后相关633/0，34383.7226ms，日志server/data/runtime-verification/fashion-jade-offers-merged.log。自建20340/20341及原元宝回归20240/20241已无监听；发布主线及实施分支后继续剩余商品依据审查。
