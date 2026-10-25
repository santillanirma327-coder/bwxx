# 魂玉合成与抢占材料守恒

更新：本页修复已随bdd92c3单独合入main，见[兵符合入记录](rune-lifecycle-integration.md)；原阶段“仅组合”说明保留作历史。

后续[穿戴/转移目标资格边界](rune-equip-boundaries.md)已补175级/10星及武将类型检查，包含原生拒绝与解锁验收。

2026-10-25：基于组合877451c，业务e606682、回包顺序1a705cc，合入自有组合3e526cf。主线只合原生验收工具3742b2a（合并143fdf6），仍未注册RuneModule，也未整体合入协作者其他5个模块。

## 复现和规则依据

原客户端`reference/third-party/main.beautified.js`的`gClLs/gQkCostLs`按高到低列同组低等级材料；普通合成`gHyCbCost`只列直接下级。真实220条魂玉中32条为1级，188条可升级配方均二合一，一级当量为2的幂。`onSoulChoices`排除当前武将，抢占20913用于跨武将。

原服务端同槽自抢会把仍在槽内的魂玉再返一颗进包；快速合成升序凑料允许超额，如1+2+2当量合出4，丢1；覆盖不同组/同级或高级旧槽时不返还；合成也缺少其他槽同group校验。新增20项先跑9通过/11失败（`rune-material-repro.log`）。

修复拒绝同武将抢占，跨武将旧目标只返一次。合成按种类计数而非逐颗展开，降序选择不超过剩余当量的材料，同级优先使用当前槽；总当量必须恰好相等，否则不扣。当前槽未参与扣料则退回背包，包括不同组、同级或高级旧魂。普通合成仍只用直接下级，其他槽已有同group则提前拒绝。非法槽继续沿用原模块的出料进背包语义，本批不扩展这条策略。

## 原生费用缓存

首次原生五项通过后，实看截图发现合成后的下一次费用还显示扣前背包3颗，真实剩2颗。新增原生断言在旧服务复现`3 !== 2`（`rune-material-native-cost-repro.log`）。原因是`rv17061`立即重建窗口，而异步背包推送尚未到达。

S17061现在在成功包之前排入完整R17000背包替换，二者均经事务包装延迟到提交后发送，失败一起丢弃。最终截图由旧3/2变为2/2，`nextCost`中shown=actual=2、cost=2。

## 验证

在组合工作树`server/`运行：

```powershell
node --test tests/runeMaterials.test.ts tests/runePersistence.test.ts tests/rune.test.ts tests/runeEquippedAttributes.test.ts tests/runeHandbook.test.ts
node --test tests/*.test.ts
```

- 新`runeMaterials.test.ts`23项：自抢/正常抢占及重放、旧槽各类返还、同group拒绝、混合库存充足不足、普通配方、部分SQLite写盘失败回滚和重试、188条升级配方逐条守恒、十亿堆叠按计数扣128升红8级、成功回包前已发送落盘后的完整背包。守恒独立按配置等级计算，同时计入所有武将装备和背包。
- `rune-material-final-full.log`最终1342通过/0失败/0跳过，58.04秒；合并后`rune-material-integration-merged.log`相关87/0。首次1341/0为尚未补费用顺序断言的e606682版本。初次合并后误从根目录启动测试导致配置路径错误，改在server运行后87/0；不计为玩法失败或有效验收。
- `newbie-rune-material-combined.log`在材料修复e606682的服务，无GM前12关50/0；最终回包顺序在后续原生冷登录流程验证。

主目录`server/`连接独立组合服务，运行：

```powershell
$env:BROWSER_ORIGIN='http://127.0.0.1:19010'
$env:WS_PORT='19011'
$env:DB_FILE='data/runtime-verification/dsh-integration/game.db'
node tools/runeMaterialsBrowserAcceptance.cjs
```

`rune-material-native-cost-final.log`及`rune-materials-browser-1792905479110/`五项通过：真实快速合成按钮用已镶2级+背包1颗2级升3，1级余料保留；原生普通合成替换另一武将并返还旧防御魂；跨武将抢占/重放/自抢不增物；两次冷页面登录及SQLite一致；卸下和重复卸下总共只返一颗。第二次卸下沿用幂等成功res1。错误/资源失败数组为空，两张合成截图实看，费用2/2与背包一致。

初工具等待误用客户端已转换掉的`soul_list`字段，改真实`runeHyLs`；又误以为重复卸下应res0，按原幂等成功改验收，仅检查不增物。没有因此改服务器成功语义。现有魂玉重复武将图标和金色效果原美术仍待还原，不宣称美术完成。

下一步核对穿戴/转移入口的等级、星级和槽位限制，补剩余原生路径后再评估单独合入RuneModule；其他5模块继续隔离。持续fetch协作者原分支，目前仍8440975，保留其提交，不重写分支。
