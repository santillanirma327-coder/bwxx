# 神器搜寻世界日界（2026-11-11）

负责人：本会话；分支：`codex/continuous-capacity-20261110`。持续目标为补齐8827已有内容并达到同等可玩性，本批处理搜寻跨零点不刷新。

## 范围与基线

- 起点 `b73360d1`。真实World/Repo/S31401隔离探测：世界时间1794412799（上海11月11日23:59:59）为免费0/元宝0，推进到1794412800（11月12日00:00）仍为0/0，next_free_time仍指向已过期1794412800。SQL保持不变。
- 原因：搜寻查询、结算及默认日期用主机本地Date，与World.now脱节；保存守卫同样使用主机日期。已有来源/经济守卫不删除。
- 基线证据：`server/data/runtime-verification/continuous-20261111-artifact-search-world-day-probe.json`。新增16项世界日界回归改前1通过/15失败，见`continuous-20261111-artifact-search-world-clock-baseline.log`。

## 实施及验收条件

- 默认日期、查询投影、真实抽取、保存守卫、登录及管理员重置共用世界上海日界；保留原池、权重、费用、随机游标及奖品。
- 查询仍只读；成功事务才重置并落盘；SQL故障或拒绝动作不得消耗配额/资源或发布奖励。
- 回拨保留已保存较新日期及消费证据；免费耗尽倒计时指向该日期结束后的上海零点。
- Repo保存守卫绑定世界时钟，冷Player不得把已有绑定替换成主机时钟；分解入口不得覆盖时钟守卫。
- 旧缺日期存档初始化时保留已有次数；本批不放宽已有严格日期形状规则。
- 专项/相关/全量、原客户端真实按钮、隔离世界跨日/回拨及实际停服同库冷恢复全部通过后集成。
- 原生工具独占21320/21321、独立数据库和覆盖目录；只改隔离World.timeOffset并在finally恢复，不改主机或正式9000/9001。

## 进展

业务`b31534ed`（src树`30702f89520e2b194fcbae4ed5e372a04a5a1a1b`）已主线合并`6d48e0f2`，src树精确一致。合并后相关982/0、5164.4906ms，日志`continuous-20261111-artifact-search-world-clock-postmerge.log`。经济回归中一处旧夹具的Player使用主机日期、World却固定1800000000，已统一该夹具时钟，保留原罗盘支付及失败回滚断言。战斗只读模型没有Player时钟，默认日期保留实时时钟兜底；真实Player始终优先World.now。

## 验证结果

以下命令均在`server`执行，原始日志/账号/数据库/截图留在忽略目录，不提交。

- 新增日界专项16项，UTC/洛杉矶/上海三种宿主TZ、真实World日期默认、查询不写、成功一次重置、回拨/未来刷新、三处部分SQL故障、fresh Repo/冷Player后台、分解入口、旧缺日期和显式管理重置全部通过。
- 相关：`node --test --test-reporter=tap tests/artifact*.test.ts tests/*login*.test.ts tests/*Login*.test.ts tests/acceptanceSuites.test.ts`，982/0，5245.4982ms；日志`continuous-20261111-artifact-search-world-clock-related.log`。
- 兼容专项：神器日界/angerOverflow/battle/battleTalents，18/0；日志`continuous-20261111-artifact-search-world-clock-combat.log`。
- 最终全量：`node --test --test-reporter=tap tests/*.test.ts`，14052/14052、0跳过，179411.1631ms；日志`continuous-20261111-artifact-search-world-clock-full-final.log`。首轮不兼容clockless模型的失败日志保留，不算通过。
- `node tools/runOptimizationAcceptance.cjs --artifact-search-world-clock`：暖2/真实停服冷1，`artifact-search-world-clock/optimization-1794333534348`。暖报告`clock-browser-1794333540132`、冷报告`clock-browser-1794333571393`；日志`continuous-20261111-artifact-search-world-clock-native-verified.log`。
  - 上海零点前免费0/付费0；世界跨日查询3/10且SQL精确不变。实际鼠标三抽后free3/buy0/游标103/6000元宝。
  - 回拨仍free0，刷新指向已保存新日之后的零点；原生220确认后5780元宝/buy1/游标104，metadata保留。
  - 真停服同库冷登录保留全部奖品和配额，再推进同一日不重赠免费；下一次真实付费5560元宝/buy2/游标105。
  - 冷恢复oracle按既有GeneralModule登录迁移核物理62→钱包-80、63→-77等额守恒，非丢奖；首轮漏62导致的验收脚本失败保留，修复oracle后整轮重做通过。
  - 跨日挂机提示会遮住真实按钮，脚本在点击前关闭无关弹窗，不绕过按钮可见性或命中校验。两份报告clockRestored=true，错误/原生错误/资源失败均空，SQL完整性ok，隔离监听端口已退出。
- 来源/支付原生补验：`--artifact-search-authority`，暖2/真实停服冷2，`artifact-search-authority/optimization-1794333533248`；日志`continuous-20261111-artifact-search-world-clock-source-native.log`。真实坏SQL拒绝、免费3/罗盘1/220元宝以及冷5560/buy2/游标6保持。
- 分解原生补验：`--artifact-dismantle`，暖3/真实停服冷2，`artifact-dismantle/optimization-1794333587381`；日志`continuous-20261111-artifact-search-world-clock-dismantle-native.log`。原480铁/5600石/30魂预览、备用1件120铁和冷1440铁/600元宝保持。
- 实际查看了跨日免费3、回拨付费5780/9、冷付费5560/8、来源冷支付和分解冷耗尽截图。原协议/配置/RNG/奖励投递语义未改。

持续目标active；本批完成后继续查真实玩法与数据一致性缺口，不宣称整体可玩性或长期容量验收完成。

## 接续基线

主线合并后用三份独立SQLite/真实World/S31303确认：暖钱包100000锻器石，实际SQL变坏JSON或已消费至0时，神器8→9仍返回成功，钱包被覆写成98400；健康对照也为98400。证据`continuous-20261111-artifact-upgrade-source-probe.json`及同名log。下一批先补培养入口经济来源失败回归，再修复，不将本批搜寻守卫扩大成未验收的培养完成结论。
