# 兵符目标武将门槛

更新：本页修复已随bdd92c3单独合入main，见[兵符合入记录](rune-lifecycle-integration.md)；原阶段“仅组合”说明保留作历史。

2026-10-25：自有组合工作分支`codex/rune-equip-boundaries-20261025`，业务134bdb8，自有组合e62a307；基于f72cdce。主线只合验收0fba3fb→bbcd908，仍未注册RuneModule，其他5个迁移模块也未整体合入。

原客户端`main.beautified.js`的`heroMainUi.udTabLs`读取主角等级与`hero_rune_data#1.open_lev=175`；`gIsSBf`要求武将配置`max_star>9`，`gBfLock`要求当前星级达到`hero_star_limit=10`。使用主角等级，不能误用武将等级（验收武将仍100级）。

原服务端仅手动穿戴/整符转移检查当前10星，未查主角等级或武将类型；已有兵符时的一键穿戴、镶嵌、抢魂和槽内合成又可绕过当前星级。`runeEquipBoundaries.test.ts`26项先复现10通过/16失败（rune-boundary-repro.log）。

六个写入入口20903/20904/20905/20909/20913及合法目标槽的17061共用目标资格校验：配置支持10星以上、当前星级达标、主角等级已开启。原有合成兵符归属/阵营/同group规则保留。旧存档仍可卸魂、卸符或转出给合格目标，不锁死回收；不删除旧装备、不迁移旧存档，不把这条门槛扩展为旧存档属性清洗或其他玩法全局开关。无目标槽的背包合成沿用原规则。

在组合`server/`：

```powershell
node --test tests/runeEquipBoundaries.test.ts tests/runeMaterials.test.ts tests/runePersistence.test.ts tests/rune.test.ts tests/runeEquippedAttributes.test.ts tests/runeHandbook.test.ts
node --test tests/*.test.ts
```

相关113/0；`rune-boundary-full.log`1368/0、0跳过，64.79秒；合并后`rune-boundary-merged.log`113/0。每个入口测试174/175边界、9/10星、配置最高9星伪造10星、合格目标，以及缓存与直接读SQLite一致；另外验证低门槛旧存档可回收、低星源可转出。单位测试不足以证明全部原生协议均已验收。

主目录`server/`连接独立19010/19011及dsh-integration/game.db：

```powershell
$env:BROWSER_ORIGIN='http://127.0.0.1:19010'
$env:WS_PORT='19011'
$env:DB_FILE='data/runtime-verification/dsh-integration/game.db'
node tools/runeMaterialsBrowserAcceptance.cjs --equip-boundary
```

`rune-boundary-native.log` / `rune-materials-browser-1792905836518`七项通过。仅新建隔离号：主角174/目标9星时，原生controller发送的六种请求均失败且材料不动；退出页面后仅升级本工具测试号至175，目标仍9星，六种请求继续拒绝；再退出升目标10星后，真实快速合成按钮和后续普通合成/抢魂/拒重/卸下/两次冷登录流程正常。原客户端gBfLock在9星为true、10星为false；原生费用2/2与背包一致。errors/failedRequests空，两张175级合成图实看。门槛拒绝通过真实协议验证，不声称点击了客户端本来不开放的按钮。

本批核对PID22080、19010/19011及server-rune-boundary-combined.log独立库归属后停止组合服务；主19000/19001 PID9720继续运行。正式库/原账号池不动。对方分支仍8440975，无新推送；保留原提交，只改自有组合。

下一步补整符转移20904、兵符合成17060、候选查询20911/20912等剩余原生路径及回包同步，再评估隔离移入RuneModule。兵符#3文本技能与原金色装饰/魂玉重复图标仍待处理。
