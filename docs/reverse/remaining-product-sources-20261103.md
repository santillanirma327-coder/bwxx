# 剩余商品来源审查（2026-11-03）

基线e975537，分支codex/remaining-product-evidence-20261103。当前292条目录为普通充值12、已接元宝189、待接91；本批只补可复查来源依据，不改变运行时。

## 原配置核验

- 原manifest的143份game配置：140份原hash文件与服务端导出逐字节一致；attr_base_data、guild_war_data、help_data共用a3a6bf43，内容均为{}，三份空共享别名单列，不计作缺失奖励表，也不称143份全一致。
- 检索GameData所有已导出表中的charge_id/product_id/recharge_id与activity_data#2.rules精确SKU引用；英雄、道具、任务的相同数值不当商品外键。此检索范围不能证明间接或原服务端提供的奖励均不存在。
- 1301/1305仍缺原逐级奖励来源；1302依赖真实段位赛，不能以DragonArena替代。定制礼包type52原期次rules/rules2为空，仍需补原依据。

## 可继续的3804

charge.type38的3804关联activity.type35蜀道古藏的5份非空rules，而非龙脉养成dragon_vein_data。其余6个type38商品仍待原奖励/资格。type35还有15份空rules的旧主玩法期次，不作为礼包期次。

| 原期次 | activity_id | 原价/售价 | 限购 | award_id | 入口 |
|---|---|---|---|---|---|
| 1074032 | 3501 | 1288/128 | 1 | 3501001 | 1 |
| 1077025 | 3501 | 1288/128 | 1 | 3501002 | 1 |
| 1079032 | 3501 | 1288/128 | 2 | 3501002 | 3 |
| 1081029 | 3501 | 1288/128 | 2 | 3501004 | 2 |
| 1083025 | 3502 | 1288/128 | 1 | 3501005 | 1 |

五期奖励完全相同：元宝1280、1000660×12、2000131×2、67×5。原独立查询19233包含charge_id/close_time/record_id/cost_price/sell_price/had_buy/total_buy/award_list；原SwingGiftCtrl.opSdgcGift与SdgcGifUi可直接打开独立礼包。缺失静态战报须隐藏，不能拿玩家战报同ID冒充。原历史绝对时间保持，当前2026年不重新开放。

接续边界：只接3804的5期独立礼包，不以19221的空主玩法数据伪造蜀道古藏挖宝恢复；先明确实际可达入口，再验付款、完整奖励、限购和真正同库重启。

## 安全探针及验证

工具server/tools/auditRemainingProductSources.cjs使用91份独立SQLite，逐SKU经真实createModules/12302安全拒绝，持久SQL、缓存及pending均不变。91次拒绝仅证明当前安全保护，不能计作91项商品完成，也不证明91项奖励全部缺失。

报告：server/data/runtime-verification/remaining-product-sources/audit-1793649321478/report.json；日志remaining-product-sources03.log。商品可用性与充值状态相关119/0，1789.4024ms，remaining-product-sources-related.log。本批无运行时代码变化，沿用上一批4479/0全量，不重复声称新全量。

正式9000/9001、正式玩家数据、既有备份及系统时钟未动；后台共享affinity3、Idle，持续目标与原bwxx自动接续保持。
