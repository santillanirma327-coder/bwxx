# 炎山高难度与战斗星条件

2026-10-25：YanshanModule已单独合main d1f59b1。原作者db4b203通过cherry-pick -x保留为a454746，结算c965166→017c6e2、高难度68941cf→f8d782c，验收75d93f4/f26d839。其他命诏、将星录、寻宝、龙脉和军团战未整体合入。

## 可调本地规则

原数据的前9档单位可解析，保留其等级10/27/48/76/102/126/145/163/180。10~30档缺少引用单位，在`server/data/local-gameplay/yanshan.json`逐档配置明确的原始单位ID、现有102009六人模板、195起每档+10的等级和9星，最高395级。仅原单位不能解析且原ID/难度精确匹配时启用；未知或坏配置继续拒绝，未来补回原单位会自动优先使用。

这些是为可玩性恢复的临时本地数值，不是找回的8827数值。条件选择种子也未提供，当前三格分别使用conditions_1[0]、conditions_2[(关卡-1)%池长度]、conditions_3[(关卡-1)%池长度]，规则同样写明来源；不再绕过conditions_3的战斗条件。

## 星条件按实际结果判定

- 阵容人数、每队阵营数、两队合计阵营数沿用原条件数据。
- 回合数：两场实际回合均不超过门槛，等于门槛可得星。
- 总死亡人数与每队死亡人数分开检查，以战报中最终存活状态为准，过滤统计填充项，不把复活后的武将误算为最终阵亡。
- 剩余血量：每队分别以真实开场hp_max和结算our_hp_left求和，严格高于门槛；正好50%不满足“高于50%”。BigInt交叉相乘避免大血量在临界点被浮点舍入。
- 战败不授星；缺少/异常战报、缺失星条件池不静默授星。已有最好星级通过条件位累计保留，重复挑战不降星、不再发首通奖励。

## 验证

新yanshanDifficulty10项：四类战斗条件的边界/两队分别计算/缺记录或失败、30档双队敌人和原前9档等级、三条件池轮转覆盖、真实第10档胜利及第30档失败、大整数HP、未知敌人/缺条件池拒绝。以仅加导出别名、无算法修改的c965166临时副本复现1通过/9失败（yanshan-difficulty-repro.log）。相关48/0；组合`cd server; node --test tests/*.test.ts`的yanshan-difficulty-full.log **1420/0**、0跳过、48.71秒。

独立主线同命令yanshan-main-full.log **1391/0**、0跳过、48.56秒；合并后`node --test tests/yanshan*.test.ts tests/rune*.test.ts`的yanshan-main-merged.log **171/0**。多出的组合29项为尚未移入其他模块的测试。无GM新号前12关newbie-yanshan-main.log **50/0**。

主线隔离19000/19001、runtime-verification/game.db，在server设置BROWSER_ORIGIN/WS_PORT/DB_FILE后：

```powershell
node tools/yanshanBrowserAcceptance.cjs --late-difficulty
node tools/runeEquippedBrowserAcceptance.cjs --quick-wildcard
```

两条须串行执行：直接同时建夹具账号可能争用SQLite写锁。本批首次并行兵符建号出现database is locked，发生在工具findOrCreateAccount、未进入游戏；串行重跑yanshan-main-rune-smoke-serial.log七项通过，不改生产事务迁就测试竞争。

yanshan-main-native.log / yanshan-browser-1792912047869六项通过：真实双队与预览、十关30星和三宝箱+终点精确7500残卷/500通卷、不重复首通/领取、冷登录仅升一档；另一1级/1星号真实失败；受配置支持的330级15星6阶觉醒队挑战临时第10档195级敌人真实胜利并持久化首通，挑战第30档395级敌人真实失败不发星奖，分别冷登录保持。错误/资源失败数组为空，八张主线关键详情/胜负/30星/冷登录/高难度图实看。截图中高档胜利只有两星，真实超过3回合的第三星未授予。

初测试使用18星或不受支持等级、没有合适阵营，不能据此断言“应该必赢”；已换成配置支持的15星330级6阶觉醒魏国两队，实测第10档胜、第30档败，不用forceWin或下调敌人迎合断言。验收证明当前配置与结算一致，不证明最终平衡已达到原服。

原数据未给重置周期，当前仍用满30星且全部领奖后的本地推进规则，最高难度/排行/周期将继续审查。美术按用户要求仅保证可用贴图，原图恢复不作为功能阻塞。

主线隔离新PID18872/server-yanshan-main.log，已加载f8d782c且与合并生产一致；组合19010/19011 PID15508/server-yanshan-difficulty.log。启停继续核当前PID/端口/库。对方仍ff23084，Yanshan源码与旧fc8fa82无内容变化，index只接本模块并保留Rune，未改写对方分支或合未验其他模块。正式9000/9001、正式库和原账号池未操作。
