# 未接入商品购买可用性（2026-11-02）

负责人Codex；基线f97452e；分支codex/charge-product-availability-20261102；业务2da9a68。

## 改动与范围

洛阳商队修复后，原通用发货仍对其他未实现类型只warn并返回空奖励，随后累计充值/VIP、月卡和活动进度并回12302成功。本批逐商品复现剩余21类141个SKU；其中1301/1302/1304/1305四款战令仅给基础元宝，实际权益未接通，也列为未完成发货。

共享校验先根据真实product.type判断是否存在实现。现有礼包类型映射和独立处理类型保留，采集之证1303/type20与冥沼凭证1306/type40只按这两个精确SKU放行到各自校验；其他未知类型或这两类型的未来未知变体拒绝。type19继续使用洛阳商队原提示。拒绝在元宝、累计充值、VIP、月卡/活动进度及奖励变更前发生，原事务回滚日修复并保留无关pending。

原表292个商品的入口分类如下；“既有路径”仍要通过该路径原有等级、周期、限购等规则，不表示每个商品当前都能购买。

| 分类 | 类型或SKU | 数量 |
|---|---|---|
| 进入既有资格/发货路径 | 0/1/2/3/4/5/7/8/9/10/11/32/34 | 133 |
| 独立凭证实现 | 1303/type20、1306/type40 | 2 |
| 上批已拒绝 | type19 | 16 |
| 本批拒绝 | 6、12..18、21..27、33、35..39 | 141 |

本批约束后续购买；既有账号历史累计及奖励保持。未擅自把尚未完成的活动商品当作普通元宝充值出售，也未注册未验候选。

## 验证

server目录执行：

```powershell
node --test --test-concurrency=1 tests/chargeProductAvailability.test.ts tests/luoyangUnavailable.test.ts tests/welfareEconomy.test.ts tests/privilegeSettlement.test.ts tests/jadeMine.test.ts tests/mingzhaoOrder.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --charge-availability
```

新增146项在基线144失败/2通过，charge-availability-baseline.log；诊断中保留实际成功回复和SQL累计充值，两个凭证正向用例原版也通过。专项验证141商品各自原type和伪装type0、整库/角色/pending不变、跨日回滚、批量共享发货、未来type41与未知type20/40变体默认拒绝；1303/1306均准确发放1280元宝、128元进度和权益，实际冷Player恢复并拒绝重复。

相关269/0、0跳过，charge-availability-related.log，5294.7484ms；完整4012/0、0跳过，charge-availability-full.log，445992.7731ms，stderr空。运行时和测试源码相对业务2da9a68差异为空。

## 原客户端及真实重启

独立20230/20231、charge-availability/optimization-1793608099201，charge-availability-native.log返回NATIVE_OK，正常5项/真正停服同库重启3项。原客户端分别发141商品原type和伪装type0共282请求，均拒绝、无奖励、所有模块内容及非设置时间戳不变；原RechargeCtrl.rechargeMoney经本地GM购买路径也拒绝。该GM路径原有saveAll可能保存其他pending，仅对其断言业务数据不变。

原普通充值仍得66元宝/6元进度，1303与1306原购买控制器路径各得1280元宝/128元进度和独立权益；冷后余额2626、累计262元及两份权益完全恢复。正常/冷的页面、分发和资源请求错误均0。调用的是原购买控制器，不冒称逐个点击未开放活动界面。

验收沿用上一批驱动并由CHARGE_AVAILABILITY_AUDIT选择独立目录及商品集；普通洛阳套件参数保持。为聚焦长序列购买校验，显式预置该测试号在线礼包满时长/全已领，避免后台计时正常改档干扰整库对比，不称真实挂机得到这些奖励。客户端独立11102设置保存只有在实际观测到并发时才允许自己的updated_at变化，内容与其他时间戳仍检查；正常0次、冷3次，未豁免任何经济数据。

已实看正常supported-topup-reward.png和冷actual-restart-rejected.png；普通66数字有批量拒绝提示叠加遮挡，冷后2626余额和未开放提示可见。金额和权益由协议/SQL验证，不宣称完整弹窗无遮挡或主城场景视觉通过。

测试与验收共用两逻辑核心预算，Node Idle；全量单工作进程亲和性1，其余亲和性3。正式实例、数据库、游戏时钟和既有备份未改。下一批核对已实现类型中的限时养成/级数礼包type10/11资格、限购和精确SKU，继续处理主线明确缺口。

## 合并复验

工具/文档5932ffe、主线合并2862f30。合并后相对5932ffe的运行时/测试/工具差异为空；相关269/0、0跳过、4395.4794ms，charge-availability-merged.log，stderr空。修改文档486个本地链接检查无缺失；最终文档提交随后推送，并以ls-remote核实main。
