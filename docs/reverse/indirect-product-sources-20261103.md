# 剩余90项商品的间接来源审查（2026-11-03）

基线d4f7d71，实施分支codex/indirect-product-sources-20261103。沿用[直接来源审查](remaining-product-sources-20261103.md)，本批固化原客户端和协议的间接消费路径，不改运行时，不把安全拒绝算商品完成。目录仍为292项：普通充值12、元宝190、待接90。

## 原包消费链

| 协议 | 原客户端消费方法 | 可确认的数据来源 | 尚缺的实际值 |
|---|---|---|---|
| 19328 | RechargeCtrl.rv19328 | show_list含gift_id、items、cost、worth、limit_num、buy_num | 每个SKU的原奖励、资格、期限与限购值 |
| 19401 | SwingGiftCtrl.on19401 | gift_list含charge_id、fix_list、gird_list及option_list；价格按charge_id查charge_data | 定制固定奖励、每格可选集合与数量、资格和限购 |
| 19512 | CombSerCtrl.rv19512 | 合服定制包带charge_id、price、固定奖励、选择格及限购 | 合服资格、期限和精确SKU奖励，不能据同价并入普通定制 |
| 19441 | SwingGiftCtrl.on19441 | 包带所选武将、star、status、charge_items、charge_id、charge_status和次数 | 逐星奖励、实际升星资格、付费与免费领取关系及限购 |

getChargeData只将SKU转为字符串后查charge_data.product，不按商品type推导奖励。协议只证明字段结构，不能补出字段值，也不能据此断言19328覆盖全部超值礼包SKU。

## 可重跑核验

工具server/tools/auditIndirectProductSources.cjs同时核验四个原方法消费字段和原recv协议嵌套字段，保存原方法正文、行号及SHA256。对GameData的678份表（排除charge_data后677份）递归检索charge_id/product_id/recharge_id/gift_id及其camelCase形式，覆盖嵌套对象和数组。

本次仅命中已知三个凭证的10个引用：1301三期、1302四期、1305三期；未新增可靠商品奖励映射。activity.type52的4期及type59的2期rules/rules2均空。grow_gift_data共28条，gift_id为999800及999999～999973，与待SKU无交集；相同价格、名字和独立命名空间的id不能用来绑定商品。

报告server/data/runtime-verification/indirect-product-sources/audit-1793651007765/report.json，日志indirect-product-sources01.log。此前3804接入后90份真实SQLite拒绝及SQL/cache/pending不变报告位于remaining-product-sources/audit-1793649848807/report.json；本工具没有重复声称实购、原生或冷恢复验收。

这是有界检索，不能证明所有间接来源或原服务端数据都不存在。1301/1305继续等原逐级奖励；1302继续等真实段位赛。其余SKU在未取得完整奖励和资格前继续安全拒绝。

## 接续

本批无运行时变化，沿用3804批次完整4524/0和最终相关454/0，不虚报新全量。正式服务、玩家数据、备份与系统时钟未动。沿持续计划继续审查福利默认建档、跨期及基金边界；优先复现可独立验证的问题，商品资料缺口继续保留，不因资料不足停止整条主线。
