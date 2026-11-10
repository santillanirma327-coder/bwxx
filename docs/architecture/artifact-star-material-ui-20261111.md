# 神器升星材料页面同步（2026-11-11）

负责人：本会话；分支`codex/continuous-capacity-20261110`；起点`e20949cc`。此前真实鼠标升星后SQL已扣1000→990魂，但当前升星页下一档仍显示1000/20，截图保留于前批培养来源验收。

本批先补R31304与普通背包R17000的消费顺序、失败不通知和通知失败不吞持久成功的专项，以及原客户端页面文字回归。使用21350/21351与独立数据库，复用培养原生场景并显式开启`ARTIFACT_STAR_UI_ACCEPTANCE`，验证暖990/20、同角色真正停服重启后再升星1320/40；不得重开页面或手动刷新掩盖计数旧值。

仅修必要回包时序，原费用/库存、来源指纹、上限与失败事务保持；相关/全量与原生暖冷验收通过后集成，持续目标active。

## 实施与验收

业务`27addaab`、主线合并`7fece577`，src树`ca976422e28fffccec95c088504c4ade08b9b15c`精确一致；合并后相关1108/0、5849.7695ms，日志`continuous-20261111-artifact-star-ui-postmerge.log`。运行时仅两行：成功R31304之前追加一个独立afterCommit普通背包快照。费用/落盘完成后才发，失败事务丢弃；独立通知异常沿用Player效果隔离，不阻止已持久成功回包。

原客户端`GACtrl.on31304`立即exeMainUi，升星页从PropsCtrl取材料。改前真实包序storage4→31304→storage2，PropsCtrl最终990而页面固定1000/20；修复storage4→storage2→31304，仍打开的页面990/20，无须重开/刷新。

验证在`server`执行：

- `node --test --test-reporter=tap tests/artifactStarUi.test.ts`，改前2通过/2失败，`continuous-20261111-artifact-star-ui-baseline.log`。
- 改前`node tools/runOptimizationAcceptance.cjs --artifact-star-ui`实际失败：`artifact-star-ui/optimization-1794337726360/cultivation-browser-1794337727637/report.json`记录label1000/20、souls990和包序。保留失败输出，不算通过。
- 相关`node --test --test-reporter=tap tests/artifact*.test.ts tests/economyBackgroundState.test.ts tests/playerModuleSource.test.ts`，1108/0、11784.6027ms，`continuous-20261111-artifact-star-ui-related.log`。
- 完整`node --test --test-reporter=tap tests/*.test.ts`，14225/14225、0跳过，150139.7781ms，`continuous-20261111-artifact-star-ui-full.log`。
- `node tools/runOptimizationAcceptance.cjs --artifact-star-ui`暖3/真实停服同库冷2通过：`artifact-star-ui/optimization-1794337904290`，暖`cultivation-browser-1794337913491`、冷`cultivation-browser-1794337939646`；日志`continuous-20261111-artifact-star-ui-native.log`。
  - 暖：真实升星扣10魂/1本体，页面990/20；同时保留原坏源拒绝/实际升级/幻形/重生/合成验证。
  - 冷：同库真实重启保持原返还和库存，实际再升级扣1800石，再真实升星扣20魂/2本体至2星1件，仍打开的升星页直接1320/40，5500元宝不变。
  - 两份报告错误/原生错误/资源失败均空、SQL完整性ok，独立21350/21351已退出；暖990/20和冷1320/40截图均实际查看。
- 四项新增协议测试含正确包序、部分SQL失败不发包、业务拒绝无背包通知，以及背包传输抛错后仍回已持久成功，均通过。

原始截图/数据库/账号/日志在忽略目录，不提交；正式环境未变。持续目标active。

## 下一步取证

转向真实功能覆盖：客户端GzlCtrl主动请求19158并通过19160领奖，GzlModel读取`duan_war_order_data`，服务端全85模块/611处理器实际注册中两者均不存在。配置含phase4期和award86行，默认零包不能建立战令期次；证据`continuous-20261111-cross-fight-order-registration-probe.json`。下一批先核段位战令的期次、胜场与实际战斗来源、普通/进阶奖及现有充值入口契约，再建立公开协议与原生复现，不把新增一个默认响应当作玩法完成。
