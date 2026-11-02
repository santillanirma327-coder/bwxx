# 自选礼包持久经济依赖与后续计时审查（2026-11-02）

负责人 Codex；基线 cd80111；分支 codex/gift-selection-state-20261102；业务 924141f。

## 已实现范围

17037 在原有玩家原子事务内，先复用 `assertEconomicState` 独立验证 bag/wallet 的持久 SQL 与当前 pending，再规划礼包消耗和所选收益。异常 JSON、null、数组、负余额、非法背包字段、重复实例和回退编号不再被正常缓存遮蔽。无论奖励是实物还是资源，都保护两个依赖。

现有 74 种礼包、667 个选项、批量/绑定/资源映射保持。拒绝不保存无关 pending、不创建默认钱包、不发成功或奖励；合法 pending 和 metadata 随成功结算保存，SQL 部分写入失败完整回滚后可重试。原测试夹具补真实 repo 依赖，未放宽原金额、数量、越界和故障断言。

## 验证证据

在 server 目录执行：

```powershell
node --test --test-concurrency=1 tests/giftSelectionState.test.ts tests/giftSelection.test.ts tests/playerMutationNotifications.test.ts tests/bagConsumables.test.ts tests/randomGift.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --gift-selection-state
```

- 新增 23 项，原版 14 失败 / 9 通过；修复后专项及相关 79/0。日志为忽略目录 `server/data/runtime-verification/gift-selection-state-baseline.log`、`gift-selection-state-related.log`。
- 全量 3796/0、0 跳过，581295.4113ms，stderr 空；日志 `gift-selection-state-full.log`。单工作进程、Idle、亲和性 1，源码与业务 924141f 一致。
- 原生最终 `gift-selection-state-native02.log` 返回 NATIVE_OK；正常 6 项、真正停服同库重启 1 项通过。独立 HTTP20200/WS20201，证据目录 `gift-selection/optimization-1793602809725`；不是只关闭客户端重登。
- 原生六组坏 SQL 在实际暖会话中拒绝且全模块 SQL 不变；真实鼠标勾选及确认按钮消费两箱得 100 指定碎片、两材料箱得 500 万铜钱、神兵箱得指定神兵且原强化实例不变。数量控件使用客户端原生 `setCurNum` 设置批量值，未冒称逐次点击数量加减。
- 已实看正常 `reward-2000123.png`，铜钱图标/500 万数量及顶部余额清楚；`choice-2000004.png` 的魏国筛选、九幽墨羽扇勾选、数量与确认按钮正常。实看冷 `actual-restart-bag.png`，默认道具页为空，顶部 500 万及角色场景正常。精确碎片和神兵实例、数量、等级由原生背包缓存与 SQL 双重断言验证，未将空道具页称为碎片/神兵格子的视觉验收。
- 第一轮原生因进场后客户端异步保存 rfScale，导致全模块 SQL 快照断言失败；保留 `gift-selection-state-native.log`。工具等待真实渲染设置保存完成再抓拒绝前快照，第二轮完整通过；未缩小 SQL 对比范围。

测试与验收共用本机两逻辑核心预算。Node 主进程 Idle，亲和性 1/3；浏览器子进程亲和性 3，个别 Chromium 子进程自行提升优先级，但仍受同一两核亲和性预算。未触及正式实例和既有备份。

## 下一批：在线计时后台保存

`node tools/auditOnlineGiftBackground.cjs` 使用六份新建隔离 SQLite，不读取正式角色。每份先通过真实 OlGiftModule.onEnter 建立正常计时和暖缓存，再对 olGift 注入坏 JSON/null/数组，确认 30110 保留坏 SQL，随后分别执行实际 `settleOnlineGift` + `flush(true)` 的后台和断线模式。

首轮临时探针六组查询均保护 SQL，六组后续保存均覆盖坏记录。生产调用位于 world.tick、Session.cleanup、LoginModule 顶号/切角色，且其他 `commitMutation`/saveAll 也可能保存已有 dirty olGift；仅给查询或某一个计时入口加校验不足以覆盖所有保存入口。

正式工具在业务 924141f 上再次观察到 6/6 覆盖，报告位于 `online-background-audit/1793603009605/report.json`；每组保留独立文件数据库，日志 `online-background-audit.log`。当前只实跑两种结算后 flush 路径；顶号、角色切换和其他事务的覆盖风险来自调用链检查，尚未将这些路径写成已执行验证。

该缺口仍待修复，不属于本批 17037 的完成声明。下一批先确定保存前保护和断线锚点策略，再补失败重试、保留合法 pending、不累计离线时长与真实重启验收；本工具用于复现与审查，不把发现缺陷记为验收通过。

远端协作者分支 fetch 后仍为 origin/dsh/merge-ours-20261028 的 ac98e01，无新增待合增量；既有蜀道、通用活动与跨服候选继续沿用独立审查记录。

## 合并复验

文档/审查工具提交4df0261，主线合并b5380c8。合并后运行时、测试与本批原生验收工具相对业务924141f差异为空；相关79/0、0跳过、3763.9437ms，日志`gift-selection-state-merged.log`，stderr空。主线文档发布提交在此合并之后；远端以最终ls-remote核对为准。
