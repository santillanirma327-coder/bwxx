# 神器培养费用和返还边界（2026-11-11）

负责人：本会话；分支`codex/continuous-capacity-20261110`；起点`d8f800be`。继续8827同等可玩性目标，本批补培养配置完整性及最终数量边界。

四份SQLite/真实World已复现：升级价-5或缺费用仍免费8→9；重生4294966295石+5600→4294971895超uint32仍扣500/耗主件；缺level.return仍扣费/耗主件但不返5600石。证据`continuous-20261111-artifact-cultivation-reward-probe.json`。

范围：31303所有中间等级费用、31304同名件及魂/高星令牌费用、31310幻形费用、31306基础/等级/星级/幻形完整返还、17055碎片价格与产物归属；所有五入口事务内最终钱包uint32、变化的背包实例/数量signed int32。保留旧合法未变高额存量、1级/0星明确空返还、原培养/幻形/同名库存及来源指纹、事务/冷恢复语义。

先补正式失败回归，再实现完整配置验证及后置上限。专项/相关/全量、原生真实按钮与实际停服同库冷恢复通过后集成。原生验收使用独立端口/库/覆盖目录，不碰正式9000/9001、正式数据库或主机时钟。

## 实施

业务`aba7b90a`，主线合并`927b9b1f`，src树`9c8e6b4308bc767365a540fb1b9d09fb66d43533`精确一致。合并后相同相关命令1104/0、5765.9337ms，日志`continuous-20261111-artifact-cultivation-bounds-postmerge.log`。

`artifactCultivationRewards.ts`完整校验描述符数量、已知道具、原材料种类、gain/loss、绑定及安全正整数（数字字符串保留，布尔/空串不转换）。升级逐行验证全部中间价并安全汇总；升星同名件正整数、魂/高星令均必需；幻形仅原令牌；重生基础本体碎片、等级石、星级魂/高星令、幻形投入均完整校验后再扣费。1级/0星只有原明确空字符串返还被接受，不把缺字段或空对象当成零投入。

碎片合成验证正整数原价、总需求及与碎片ID对应的本体，不能借合法紫碎片配置兑换另一个已知神器。五入口共用事务内后置验证：变动的钱包非经验资源uint32，新增/数量变动背包实例及堆叠signed int32；未变的旧安全高额库存保留，不借本批做全局归零或迁移。来源指纹、配额/随机游标、镜像库存、原升级/培养/返还金额保持。

## 验证

以下均在`server`执行。原始数据库/账号/截图/日志保留忽略目录，不提交。

- 改前77项：30通过/47失败，`continuous-20261111-artifact-cultivation-bounds-baseline.log`。随后增加24项返还数值及1项数字字符串兼容，最终新增102项。
- 相关：`node --test --test-reporter=tap tests/artifact*.test.ts tests/economyBackgroundState.test.ts tests/playerModuleSource.test.ts`，1104/0、9459.2488ms，`continuous-20261111-artifact-cultivation-bounds-related.log`。
- 完整：`node --test --test-reporter=tap tests/*.test.ts`，14221/14221、0跳过，140510.6474ms，`continuous-20261111-artifact-cultivation-bounds-full.log`。
- 单元覆盖坏-5/0/小数/布尔/空串/溢出费用，漏项/错货币/额外被忽略项，多级中间坏价，同名件异常、高星额外令缺失，四组返还配置/数值坏源、倍数异常、错本体碎片，高星累计令缺失，合成坏价格/产物，钱包及碎片精确上限/超限回滚，新实例ID超限、旧未变高额余额/物品保持、1级0星合法空返还和数字字符串兼容。
- 原生`node tools/runOptimizationAcceptance.cjs --artifact-cultivation-bounds`：暖2/真实停服同库冷2通过，独占21340/21341；`artifact-cultivation-bounds/optimization-1794336900258`，暖`bounds-browser-1794336906076`、冷`bounds-browser-1794336933783`；日志`continuous-20261111-artifact-cultivation-bounds-native.log`。
  - 原生实际点击重生和确认，预览5600锻器石/30元魂/80碎片与完整返还一致。
  - 两个独立角色分别wallet uint32+1、碎片signed int32+1被拒，500元宝、主件、培养值、原SQL及奖励通知不变。
  - 精确最大值成功：4294967295石、2147483647碎片、1030魂、5500元宝、3剩余本体，培养清除；原RoleInfo及背包精确一致。
  - 真实停服同角色冷保持全部状态与metadata；下一件未培养本体的20碎片会越界，实际再次确认拒绝，不重复扣500或消耗主件。
  - 暖冷错误/原生错误/资源失败均空、SQL完整性ok，关键预览/精确最大值/冷拒绝截图已实际查看，独立监听已退出。
- 原培养来源补验`--artifact-cultivation-source`：暖2/真实冷1通过，`artifact-cultivation-source/optimization-1794337088981`，暖`cultivation-browser-1794337090123`、冷`cultivation-browser-1794337109794`；日志`continuous-20261111-artifact-cultivation-bounds-source-native.log`。实际升级1600、升星10魂/1本体，幻形/重生/合成原费用及返还保持；冷下一次升级1800至110600石/5500元宝/10级1星3件，三类错误均空，冷截图实际查看。

## 下一步

接续上一批已查看的原生升星页旧材料计数：SQL扣至990魂，下一档仍显示1000/20。先补R31304消费普通背包快照的顺序与真实页文字回归，再决定最小修复；本批不宣称该界面问题已完成。持续目标active，整体8827同等可玩性与长期容量尚未完成。
