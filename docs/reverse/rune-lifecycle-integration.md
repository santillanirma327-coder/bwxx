# 兵符生命周期原生验收与独立合入

2026-10-25：RuneModule已单独合入main，合并bdd92c3。基础生命周期17协议可用；2026-10-26兵符#3全部18条随后完成，详见[首批被动](rune-combat-passives.md)与[触发技能验收](rune-combat-triggers.md)；部分原美术仍未完成，不能视为兵符系统所有战斗效果均已还原。

## 来源和范围

主线工作分支`codex/rune-main-integration-20261025`保留原作者：`git cherry-pick -x 8440975`得到0c5d9af；原提交的模块注册上下文含其他迁移模块，手工解决为仅import/new RuneModule。随后依次移入712c800→f66084e、e606682→9fbdb94、1a705cc→6bb1afc、134bdb8→62daf4a、本批9fb9379→c689498；对应事务/通用槽/钱包、材料守恒、费用刷新、目标门槛及生命周期修复。195d1dc新增原生工具，85e0125补成功窗动画/图片等待。源码与已验收组合一致。

本批fetch发现对方分支由8440975改写到ff23084：原6模块基于最新main重放（兵符变成35373a7），新增guildWar/time及测试。比较旧8440975和新分支，rune.ts、runeState.ts、rune.test.ts无内容变化；冲突限注册入口，未把堰山、命诏、将星录、寻宝、龙脉或新增军团战带入main。保留对方历史和自有组合，不强推对方分支。

## 本批复现与修复

- 原生合成21片消耗20后，库/背包为1，但合成列表仍显示21。S17060现在先排入完整R17000，再回成功和20901重建列表，全部经事务提交后发送；失败不会泄露刷新。
- `rv20912`把每一项都作为已穿戴魂玉，按钮固定走20913抢占。原服务混入hero_id=0背包项，导致无效抢占。现仅返回其他已穿兵符武将的有效槽位；无兵符/无效目标槽返回空列表，非法源槽和孤立魂玉不列入。未穿戴页由原客户端直接读背包，原路径仍可用。
- 候选查询不再用会补写`soul_list=[]`的访问器，缺字段旧存档保持原样；不修删历史装备。修正旧注释中已过时的“升序选料不会多扣”。
- 新`runeLifecycle.test.ts`10项：首次8项2通过/6失败（rune-lifecycle-repro.log）；补旧字段只读复现1项失败，修复后全部通过。涵盖回包顺序、精确碎片、重复合成、来源/阵营/通用槽、无效目标、双页字段、异常源槽与旧字段只读。此前13入口的失败事务/回滚/重试回归继续通过。

## 验证和证据

组合工作树`server/`的`node --test tests/*.test.ts`：rune-lifecycle-full.log **1378/0**、0跳过、53.91秒。主线独立分支同命令：rune-main-integration-full.log **1343/0**、0跳过、57.68秒；两者差35项是未移入其他模块的测试。合并后`node --test tests/rune*.test.ts`的rune-main-merged.log **123/0**。无GM新号前12关newbie-rune-main-integration.log **50/0**。

主线隔离HTTP19000/WS19001、`server/data/runtime-verification/game.db`，在server运行：

```powershell
$env:BROWSER_ORIGIN='http://127.0.0.1:19000'
$env:WS_PORT='19001'
$env:DB_FILE='data/runtime-verification/game.db'
node tools/runeLifecycleBrowserAcceptance.cjs
node tools/runeEquippedBrowserAcceptance.cjs --quick-wildcard
node tools/runeMaterialsBrowserAcceptance.cjs --equip-boundary
node tools/runeHandbookBrowserAcceptance.cjs
```

四组共23项通过，错误/资源失败数组均为空。合并前在主线独立环境核过17协议实际回包，13个变更入口各有成功操作；这是固定夹具的原生路径覆盖，不等于所有配置组合穷举或原服完全一致。

| 验收 | 证据目录（runtime-verification下） | 结果 |
|---|---|---|
| 生命周期 | rune-lifecycle-browser-1792909251692 / rune-main-lifecycle-visible.log | 4项；真实合成按钮21→1、合成窗兵符图片/名称可见、双页查询、真实整符/魂玉候选按钮、返还/拒重及两次冷登录；五图实看 |
| 通用魂玉/钱包/属性 | rune-equipped-browser-1792909101323 / rune-main-wildcard-native.log | 7项；通用槽吴魂、灭抗吴/固定战力、碎石130原生集市、卸下恢复和两冷登录；本批实看钱包/属性图 |
| 门槛/合成守恒 | rune-materials-browser-1792909101284 / rune-main-boundary-native.log | 7项；174拒绝→175仍9星拒绝→10星通过、费用2/2、抢占/卸下/冷登录；本批实看费用图 |
| 图鉴 | rune-handbook-browser-1792909101336 / rune-main-handbook-native.log | 5项；真实按钮激活/增属性、拒重、坏装饰清理与紫装饰保留、冷登录；本批实看已激活图 |

初工具过早读取已到达但尚未被客户端处理的20901、未排序集合，已修等待/集合比较；选择页等对应page回包，避免误取刚开的page0。首次成功截图在400ms动画结束前，现等isLtEnd、名称和图片纹理后再截图，确认内容显示；不修改生产逻辑迎合工具。预期拒重提示可能出现在截图中。重复武将图标和原装饰艺术仍属已知待办。

本轮继续时原先9720等旧服务已不在进程表，重新核端口后启动主线隔离PID22776（server-rune-main-integration.log，已加载c689498，与合并生产代码一致）；组合PID6416核CIM/19010/19011/独立库后已停。正式9000/9001、正式库和原账号池未操作。

下一步优先审计协作者其余模块，从堰山真实通关/失败与奖励存档链路开始；新军团战也在待验列表。兵符#3文本技能和美术恢复继续单独记录，不宣称已还原。
