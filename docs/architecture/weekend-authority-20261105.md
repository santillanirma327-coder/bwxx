# 周末礼包持久领取来源与滚动计划（2026-11-05）

负责人Codex，分支`codex/weekend-authority-20261105`，基线`7fc282d`，业务`a3e4224`。持续目标active，完成本批继续下一处有证据的问题；正式实例、存档、备份与系统/游戏时钟保持。

1. [x] 七份SQLite证据：暖SQL同日已领ids和未来日期被真实19012或后台保存覆盖；冷合法记录保留，坏日期结算已有保护。`weekend-authority-probe/probe-1793825054937/report.json`。
2. [x] 初42项25通过/17失败（678.2439ms），`weekend-authority-baseline01.log`：14个来源进度回退和3个坏SQL查询被缓存遮蔽，合法跨日原31502领奖对照已通过。
3. [x] 补自身SQL/pending与日期不回退、同日ids不丢失；合法新日期允许清理前一天ids。复用共享活动保存、31501/02和绑定/顶号保护，不改周六/周日/周一、日窗口与奖励。
4. [x] 新87专项、12文件1318/0（13129.094ms），`weekend-authority-related01.log`，含七种最后注册、五种后台、原周六/日/一至下一周六精确累计600元宝/200进阶丹、部分写入失败完整回滚重试与真实绑定/顶号。业务a3e4224完整12157/0、无跳过（613427.869ms），`weekend-authority-full01.log`。
5. [x] 当前自然日原生真实冲级按钮新6组/同库停服冷1组通过，`weekend-authority/optimization-1793827513182`，两份report的errors/nativeErrors空；暖旧领取历史拒绝、15档100元宝/100进阶丹/5万铜钱经验、冷坏日期拒绝和冷25档百年杜康/200进阶丹/10万铜钱经验截图已实看。原周末领奖以单测world固定日期验证，不改真实时钟。旧迁移原生5组/冷1组通过，`weekend-old-legacy-native01.log`与`legacy-charge-history/optimization-1793827683193`，两份report均passed且errors/nativeErrors空，冷`cold-product2-keeps-inherited-claim.png`358元宝已实看。
6. [x] 实施094e03f已推；主线合并140ea7e且运行时树一致，合并后12文件1318/0（13395.3882ms），`weekend-authority-merge01.log`。四入口已同步，远端发布以随后提交和ls-remote核对为准。
7. [ ] 下一批速战活动自身来源：七份SQLite `quick-authority-probe/probe-1793827622144/report.json` 确认暖已领历史、暖坏JSON与暖/冷错误times仍19045发5个105110、1个1000100、5万武将经验；后台抹claimed。初29项1通过/28失败（3706.2209ms），`quick-authority-baseline01.log`。当前尚未修复；后续保护自身SQL/pending、同季times/claimed与赛季不可回退，合法新季仍重置。

原始SQLite/日志/截图均留在本机忽略目录`server/data/runtime-verification/`。
