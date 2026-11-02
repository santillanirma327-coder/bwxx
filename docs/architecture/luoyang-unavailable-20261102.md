# 洛阳商队未接入商品拒绝与候选审查（2026-11-02）

负责人Codex；基线2cf52d1；分支codex/luoyang-candidate-audit-20261102；主线业务e8fa48a。候选来源ac98e01aa8152e1035ebaef96d22f143cb657e16，luoyang.ts及19074保持未注册。

## 主线修复

原表type19商品1702..1717共16个，gift/gold均0，额外礼包来自luoyang_data。原主线共享校验遇未映射type直接放行，发货函数仅warn并返回空奖励，充值仍计money/total_yuan和VIP并回成功。新增35项在基线34失败/1通过，确认这些商品即使伪装请求type0也会成功。

共享购买校验现在按真实product.type拒绝type19，提示“洛阳商队尚未开放，暂不支持购买”。拒绝发生在元宝、累计充值、VIP、月卡进度与活动计数变更之前；外层原事务回滚本次日修复并保留无关pending。候选真正接通并验收后，需以真实SKU、资格、限购和发货校验替换此拒绝规则。

server目录验证：

```powershell
node --test --test-concurrency=1 tests/luoyangUnavailable.test.ts tests/welfareEconomy.test.ts tests/welfareRejectionBoundaries.test.ts tests/rechargeStateBoundaries.test.ts tests/privilegeSettlement.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --luoyang-unavailable
node tools/auditLuoyangCandidate.cjs
```

专项35项/相关133通过、0失败，luoyang-unavailable-related-final.log，5461.158ms；覆盖16商品两种请求type、拒绝后完整SQL/角色/pending不变、跨日回滚、共享批量发货入口和合法普通充值。首轮相关命令含三个不存在的文件名，实际仅运行专项与welfareEconomy共64项；后按真实文件名完整重跑为上述133项，不将首轮当作全部相关已验。

完整3866/0、0跳过、485538.0355ms，luoyang-unavailable-full.log，stderr空。运行时与测试源码相对e8fa48a差异为空。

原生独立20220/20221与luoyang-unavailable/optimization-1793606090817；luoyang-unavailable-native03.log返回NATIVE_OK，正常3项/真正停服同库重启3项，页面/分发/资源错误均0。每轮16商品分别发type19和type0，拒绝且无奖励；实际RechargeCtrl.rechargeMoney经本地GM路径也拒绝；同一路径正常商品仍准确到账66元宝和6元充值进度，并同库重启恢复。调用的是原客户端购买控制器，不冒称点击尚未开放的商队界面。

原始12302逐请求比较所有模块内容及SQL时间戳。原客户端另有独立11102设置保存，仅在实际观测到该请求并发时允许systemSettings自己的updated_at变化，内容和其他时间戳仍严格比较；最终正常与冷轮该豁免实际次数均0。原GM路由会在命令结束saveAll，故该路径只断言完整业务数据不变，不声称它不提交其他pending。前两轮因异步设置保存令旧全局快照失败，日志native/native02保留，未算通过。

已实看supported-topup-reward.png与actual-restart-rejected.png：未开放提示、正常/冷后顶部66余额可见；批量拒绝的提示叠加遮挡普通奖励弹窗，主城背景亦未展示。本批用协议和SQL证明精确金额，不声明完整奖励或场景的视觉修复。

## 候选隔离审查

auditLuoyangCandidate.cjs可传合法Git引用，记录精确来源与主线HEAD及两个源文件SHA256。仅改静态、动态import的本地URL；保留原动态rgman getter并等待其加载，activityList用同来源隔离副本，共享依赖沿用main。不把这些适配主线的观察外推为协作者整个分支的全部行为。

最终luoyang-candidate-audit/audit-1793606728561：10份文件SQLite、8项问题现象、3项正确行为、4项规则/接口观察，luoyang-candidate-final.log；stderr仅一条明确注入的luoyang-after-first-sql。没有启动候选网络服务，也未对候选进行原生或服务器进程冷启动验收。

| 路径 | 实际观察 |
|---|---|
| 发货接线 | 精确候选server/src搜索仅有deliverLuoyangGift定义及注释，没有外部运行调用方；不能把“已接welfare”的注释当完成 |
| 19074首次查询 | 创建luoyang及其他默认pending，SQL未保存 |
| 冷坏JSON查询 | {broken经query/flush变为{bought:{}} |
| 直接发货辅助函数 | 19075成功早于奖励/次数保存；第一条真实SQL写后故障，flush失败，新连接读回原基线 |
| 未展示资格商品 | 1级角色不满足原lev80条件、面板无此SKU，直接辅助函数仍给res1；它当前未接付款路径，不称线上越权购买已发生 |
| 暖缓存遮蔽坏SQL | 直接辅助函数成功并flush，覆盖损坏的持久限购记录 |
| 数组限购记录 | bought作为数组附加属性不进JSON，SQL仍[]；冷Player再次调用辅助函数又成功并再次发奖励 |
| 相同world.now、不同宿主TZ | 候选窗口结束时间改变 |

已正确：16个商品外键/价格对应一致且无可兜底元宝；只注册19074，不覆盖19002、不误注册推送19075；正常满额限购能拒绝辅助函数发奖。

独立规则观察：满额辅助函数返回非null空奖励，未来调用方须在付款前验证拒绝；24小时样本保持24小时；30级原43200秒商品显示86400秒；展示窗口次日顺延到新一期时，已买次数仍保持。期限、分组、困难塔资格推断、活动排期与限购是否按期重置仍需可靠依据，不凭注释中的外部会话“本服口径”直接开放。

所有探针仅操作自己的忽略目录数据库，后台工具/测试共用两逻辑核心，Node Idle，全量亲和性1，其他亲和性3。正式实例、时钟与既有备份未动。下一批继续核对未接入商品和其他活动/跨服候选的实际购买链，优先处理主线明确缺口。

## 合并复验

工具/文档d1dc5a4、主线合并a873a57；合并后相对d1dc5a4的运行时/测试/工具差异为空。相关133/0、0跳过、4077.5056ms，luoyang-unavailable-merged.log，stderr空；候选在audit-1793606931909再次完成10份SQLite、8项问题/3项正确/4项观察，luoyang-candidate-merged.log。修改文档480个本地链接检查无缺失；推送后ls-remote核对最终main。
