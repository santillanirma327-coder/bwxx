# 神器培养经济与库存来源（2026-11-11）

负责人：本会话；分支`codex/continuous-capacity-20261110`；起点`c38f6315`。最终目标保持补齐8827已有内容并达到同等可玩性。

## 复现与范围

三份SQLite/真实World/S31303：暖钱包100000锻器石，SQL改坏JSON或合法已消费0，神器8→9仍成功并覆盖钱包为98400；健康对照同样98400。证据`server/data/runtime-verification/continuous-20261111-artifact-upgrade-source-probe.json`。

本批覆盖收费/消耗库存的培养31303升级、31304升星、31306重生、31310幻形及17055碎片合成。先补失败回归，再实现自身artifact与经济wallet/bag来源保护、查询前默认和失败事务边界。

仅校验结构不能识别合法的较新SQL余额；直接比较SQL与pending又会误拒未落盘合法收益。拟在Player读入时记录有限模块的来源指纹，成功保存后推进；培养入口显式启用比较。SQL与该对象读入的基线一致时保留自身pending变化，来源变化则拒绝，不自动覆盖或猜测合并。背景/跨角色保存同样不能用已拒绝的旧对象覆写新SQL。

验证条件：新增专项改前失败；合法pending收益、连续升级、部分SQL失败与重试、缺模块拒绝无默认写入、原费用/资源/培养值与metadata均保持；相关、完整测试、隔离原生真实按钮与同角色实际停服冷恢复通过后集成。正式9000/9001和数据库不动。

配置价目/返还完整性与数值上限作为后续独立证据项，不将来源保护宣称为这些边界也已完成。

## 实施

业务`c7239803`，src树`19c3c9635a2f70d31b505fcd2c806d08ecf72720`。Player在get/read/readMany及首次set时记录wallet/bag/artifact的SHA-256来源指纹，最多三个，不复制整份背包。培养入口显式启用，未扩大为其他入口的全局新拒绝规则。指纹比较针对读取时的SQL来源，允许自身合法pending收益/花费；成功事务、flush、跨玩家批量保存后推进，失败不推进。来源冲突激活的保护保留，后续saveAll/flush/跨角色批量保存同样不能覆写来源，修复原SQL后可按原pending精确重试。

Repo.saveModules新增可选事务内前置回调，使后台来源检查与写入在同一SQLite事务。Repo结构校验仍保留，不将全局校验器绑定某个Player。来源冲突不自动猜测合并余额。

五个入口在一个外层事务中先校验真实来源、再创建默认/校验业务/扣费/修改库存/返还。拒绝的业务回包抛出专用异常使整个事务回滚；成功回包、资源通知与升级/合成成功日志延后提交。原费用、星级材料/同名拷贝、幻形、重生及合成规则保持。

旧幻形测试持有被拒绝事务之前的对象引用，现按既有Player回滚契约重新取得当前存档再设置三星，未减少旧费用或失败断言。

## 验证（server目录）

- 基线58项：26通过/32失败，`continuous-20261111-artifact-cultivation-source-baseline.log`。
- 新增培养58项+来源9项：67/0，`node --test --test-reporter=tap tests/playerModuleSource.test.ts tests/artifactCultivationSource.test.ts`，1199.6637ms，`continuous-20261111-artifact-cultivation-source-unit.log`。
- 相关：`node --test --test-reporter=tap tests/artifact*.test.ts tests/economyBackgroundState.test.ts tests/*player*.test.ts tests/*Player*.test.ts`，1050/0、8892.525ms，`continuous-20261111-artifact-cultivation-source-related-final.log`。
- 最终全量：`node --test --test-reporter=tap tests/*.test.ts`，14119/14119、0跳过，135890.8995ms，`continuous-20261111-artifact-cultivation-source-full-final.log`。此前首轮全量14119/0亦通过（130899.5043ms），最终补提交后成功日志时序再复验。
- 覆盖SQL/pending坏经济、合法较新钱包/背包/神器、脏收益与外部扣款并存、来源修复重试、五入口三处部分SQL故障、缺存档失败不创建默认、连续真实升级、get/read/readMany/set读入、真实第二Player扣款、跨角色批量失败/成功、flush部分失败和afterCommit新增pending的基线推进。
- `node tools/runOptimizationAcceptance.cjs --artifact-cultivation-source`：最终暖2/实际停服同库冷1通过，`artifact-cultivation-source/optimization-1794335659980`，暖`cultivation-browser-1794335661134`、冷`cultivation-browser-1794335681096`，日志`continuous-20261111-artifact-cultivation-source-native-final.log`。
  - 原生真实鼠标升级拒绝坏JSON、合法较新wallet/bag/artifactSQL，无扣款/奖品/培养进度/源覆盖；修复后真实1600石→9级，真实升星10元魂+1同名神器→1星/剩3件。
  - 真实31310幻形扣2令，31306重生扣500元宝并返14000石/350魂/2令/480碎片，17055消耗30紫碎片合成1件；暖结果5500元宝/112400石/1340魂/10令。
  - 真停服同角色冷登录精确保持全部库存/进度/metadata；下一次真实鼠标升级扣1800，110600石/5500元宝/10级1星3件。
  - 最终及初轮暖冷报告错误/原生错误/资源失败均空，SQL完整性ok，21330/21331已退出；关键暖拒绝/9级/1星及冷10级截图实际查看。
- 搜寻补验`--artifact-search-authority`：暖2/真冷2通过，`artifact-search-authority/optimization-1794335391082`，日志`continuous-20261111-artifact-cultivation-search-native.log`，免费3/罗盘1/220及冷5560/buy2/cursor6保持。
- 分解补验`--artifact-dismantle`：暖3/真冷2通过，`artifact-dismantle/optimization-1794335391101`，日志`continuous-20261111-artifact-cultivation-dismantle-native.log`，原返还/备用身份及冷1440铁/600元宝保持。两套补验冷截图实际查看，报告错误均空，独立监听已退出。

原始数据库/账号/图片/日志留在忽略的`server/data/runtime-verification`，不提交。正式端口/数据库/时钟未变。主线已合并`5449a390`，src树与业务精确一致；合并后相同相关命令1050/0、5069.7153ms，日志`continuous-20261111-artifact-cultivation-source-postmerge.log`。持续目标active。

## 下一批证据

`continuous-20261111-artifact-cultivation-reward-probe.json`四SQLite/真实World：2008升级价num=-5或缺整行描述仍免费8→9；8级2星重生在4294966295石上返5600到4294971895（超uint32）且扣500元宝、消耗主件；level.return={}时仍扣500、消耗主件但不返5600石。待补正式失败回归、完整价目/返还与变化后上限守卫，再原生/冷恢复验证。

另有原生截图证据：升星后SQL魂数990，而当前升星页下一档材料显示仍1000/20；本批不将SQL核对宣称为该面板计数已同步。后续核R31304与普通背包快照的到达/消费次序，并补原生断言，避免把后台最终推包当成界面已更新。
