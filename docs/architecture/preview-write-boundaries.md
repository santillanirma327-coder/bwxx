# 玩家预览的持久化入口隔离

2026-10-29，负责人 Codex，分支 `codex/preview-write-boundaries-20261029`，起点 `f55a114`。业务 `6549325`、主线合并 `d23cdfc` 已推送并核对远端。合并相关70/0（`project-optimization/preview-write-merged.log`），文档334/0。

## 发现与修复

`previewPlayer` 通过原型继承真实Player，隔离row和模块、覆盖get/set/markDirty/flush/commitMutation等。但两个继承方法此前漏拦截：

- `updateRole` 直接调用继承的Repo更新角色SQL，再改预览row；只禁止flush无法阻止它。误把预览传入写角色逻辑，会令真实主表被改、真实Player内存却没同步。
- `saveAll` 在调用flush前，先遍历继承的真实模块cache并将它们全部加入继承的真实dirty集合；即使flush最终抛错，源玩家的脏状态已经改变。

现在预览显式覆盖两入口，均在任何写入或脏标记之前抛错。`saveAll` 复用已经禁止保存的flush函数；`updateRole` 明确禁止改主表。真实Player类及登录、养成、改名、VIP、GM等真实写入路径不变，所有合法写入仍从真实Session玩家或事务对象进行。

这是防止开发者误用只读投影的API约束，不是恶意进程内JavaScript的沙箱，也不替代[账号/GM/支付边界](server-authoritative.md)的认证授权工作。没有修改客户端请求、存档schema、正式库、游戏时钟或奖励规则。

## 验证

- 新增4项真实SQLite回归：updateRole拒绝且SQL/双方row不变；saveAll拒绝且已缓存干净模块不被标脏；嵌套/覆盖预览及原有批量转移拒绝；真实Player改名/VIP/保存pending仍成功。
- 修改前预览10项7过3失败，真实复现主表入口未拒绝、saveAll将源dirty从1改为2、嵌套入口同样可写。日志 `project-optimization/preview-write-before.log`。
- 修改后预览/排行/战力/玩家资料/好友/VIP/称号7组70项通过，0失败、0跳过；`project-optimization/preview-write-after.log`。
- 全量2690通过、0失败、0跳过，66.395秒；`project-optimization/preview-write-full.log`。
- 原生 `rank-query/optimization-1793208892397`：正常 `1793208893279` 三项、实际停服同库冷恢复 `1793208911586` 三项通过。真实按钮/头像资料、20004升级40→41、即时/冷26121战力均一致；页面/原包派发/资源错误0，冷详情截图实际查看，19510/19511已退出。汇总 `project-optimization/preview-write-native.log`。

从 `server` 目录运行 `node --test tests/previewPlayer.test.ts`、`node --test tests/*.test.ts` 和 `node tools/runOptimizationAcceptance.cjs --rank` 复验。原生工具只使用独立19510/19511、全新验收数据库和客户端覆盖目录。

本批只修API写入边界，不作新增性能提升声明；上批的容量指标与局限仍见[排行快照优化](rank-snapshot-work.md)。
