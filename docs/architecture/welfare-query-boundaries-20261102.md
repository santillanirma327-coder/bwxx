# 福利查询只读边界（2026-11-02）

负责人Codex；基线bdc7707；分支codex/welfare-query-boundaries-20261102。按Codex内active持续目标接续，不以本批完成结束持续开发。

原福利七查询30101/30105/30108/30112/30116/30118/12303统一经过写事务，不仅默认建档，还会提交无关pending，月/日重置、限购周期和基金达标占位也写到真实缓存。新增18项真实SQLite回放在原bdc7707全部失败。

本批七查询使用已有previewPlayer独立视图，保留SQL和pending权威检查，沿用原计算投影跨期结果，不建真实默认档、不改真实领取记录、不写SQL、不触发角色全量推送。福利系统自动推送也走独立视图，避免奖励成功后的同步另开写事务。实际写入仍在原Player事务内重新计算并保存，失败/重复继续沿用上一批回滚保护。

无日期旧限购与已领记录不能因为只读查询失去第一周期依据。登录继续执行原有持久迁移，补在同一事务内绑定giftPeriodKeys；snapupWeek/dailyKey/cycleKey和毫秒月卡到期仍由登录迁移或真正成功操作落盘。七查询只投影，原生正常登录路径始终先运行onEnter，不把测试中的直接查询当作登录迁移。旧字段、奖励数量、购买资格及个人限购规则保持。

18项新增测试覆盖七查询在缺档和跨期档下的SQL全部行/角色列/真实缓存/dirtyCount及无关pending不变，存储写失败时仍可查询、跨日/月显示与实际月卡成功领奖一致、基金只投影达标标记、登录绑定旧额度和冷读取。相关旧测试调整为显式模拟onEnter，核对查询不提交pending和毫秒迁移，随后正常保存仍可落盘，未删除经济或拒重断言。

Windows / Node.js24.22.1，在server目录：

```powershell
node --test tests/welfareQueryBoundaries.test.ts tests/welfareEconomy.test.ts tests/welfareDurableState.test.ts tests/snapupSkuIdentity.test.ts tests/welfareRejectionBoundaries.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --welfare-query
```

相关213/0（9426.7881ms），原版回放18/18失败；日志在本机忽略目录data/runtime-verification：welfare-query-baseline.log、welfare-query-release-focused.log。完整及原生最终结果补在下方。独立20160/20161和welfare-query新库/客户端覆盖，不操作正式实例。

下一批继续福利依赖模块持久记录和已确认的经济边界；其他活动/跨服候选按已有审查资料逐项推进，未设计玩法不直接开放，长期稳定性仍暂缓。

最终完整3574/0/0跳过（166822.7944ms），日志welfare-query-full.log。原生正常5项/实际冷5项通过，NATIVE_OK；日志welfare-query-native.log，目录welfare-query/optimization-1793588893592。两轮七查询前后福利data及updated_at完全相等；成功充值/领取、重复拒绝、坏JSON/null保护及冷四模块恢复保持。两张月卡已领取截图已实看，页面/资源错误0。

业务13b877c；提交前fetch协作者仍ac98e01，未引入其他候选。

主线合并da11ecf；合并后运行时、测试及工具与被测分支差异为空，相关213/0（3931.8957ms），日志welfare-query-merged.log。
