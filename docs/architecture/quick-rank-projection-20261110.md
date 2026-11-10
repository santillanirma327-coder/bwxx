# 速战榜独立角色信息读取（2026-11-10）

状态：建立真实公开协议失败基线，尚未修改运行时。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`139cce0`，持续目标active。

已有实际World/Repo/14105/type10观测：快速作战成功、全局计数1，健康时总数1；无关pending英雄损坏后总数0但自身名次/次数仍1，修复英雄后总数恢复1，查询SQL不变。空速战榜也仍调用一次完整战力/副本投影。证据`server/data/runtime-verification/continuous-20261110-quick-rank-world-baseline.json`。

任务范围：为`rankSnapshots.ts`/`world.ts`增加角色行只读范围，沿用分离视图的按需外观读取，type10仅消费角色信息；无参与者时跳过角色投影。`rankQueryBatch.ts`/`rank.ts`复用同批网络读取，当前活动周期及真实全局参与次数仍由原服务读取，保持top200、分页、自身分值、原缺省形象及膜拜标记，不变更资格、费用、奖励或结算。

先在已有真实World速战测试中补实际14105后的坏英雄、空榜精确包/零角色投影，以及有参与者时只读外观三项失败基线。再补角色快照的行/外观隔离、在线/失败保存保留和离线边界、网络批次，扩展隔离原生快速作战和排名暖冷验收；定向300负载必须有真实14105参与、核全局/个人SQL并逐角色冷查，最终全量和集成后复验通过才同步主线。

改前命令`node --test --test-reporter=tap --test-name-pattern='quick rank keeps|quick rank with no|quick rank after' tests/quickActivity.test.ts`，0/3（555.0006ms），分别失败于合法参与者总数0、空榜投影1、只读限制后总数0；日志`server/data/runtime-verification/continuous-20261110-quick-rank-baseline.log`。

定向工具增加type10（限定cultivated），仅其隔离服务显式OPEN_TIME=0使用原固定上海周本地活动，正式启动配置不变。登录后每角色实际发送一次14105并用19043核个人次数1，不直接种入排名；混合阶段核total=min(人数,200)、自身次数1/真实RID稳定名次，保存后核当前区全局score和个人start/times/claimed，冷登录后逐角色实际查type10。默认type2/3/26行为保持。

工具专项11/0（754.5474ms），包含实际区号和个人/全局计数损坏拒绝。双角色3秒type10烟测passed=true，2次实际14105、2场战斗、SQL完整性ok、个人/全局各2及冷登录/冷榜各2通过。下一步同工具建立300角色type10改前基线，期间保持来源文件不变，之后实施运行时。
