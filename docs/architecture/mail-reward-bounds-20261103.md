# 邮件附件经济边界（2026-11-03）

负责人Codex，基线1c42cd8，分支codex/mail-reward-bounds-20261103。按持续计划接续16004单领/16007一键领取；正式实例、玩家数据、系统时钟和备份不动。

## 复现与实现

- 四份独立SQLite见mail-reward-probe/probe-1793662069723/report.json：单领和一键在满额元宝仍回成功、标status3并写4294967345；warm坏wallet被550覆盖，cold坏wallet被当缺失后写50。
- 两条原事务内部先复用assertEconomicState校验wallet/bag的独立SQL和pending，再保存原钱包快照；完整附件发放后统一assertEconomicRewardState。任何资源越界均回滚整批原奖、所有邮件标记/时间、SQL、角色及无关pending，不发奖励和领取推送。
- 沿用原邮件归属、期限、原列表顺序及最多200封、阅读/删除和原成功码。经验int64及没有变化的合法旧高余额保持；不累计现金/VIP/充值。

## 测试进度

- 最终83项对原基线12通过/71失败，665.4572ms，mail-reward-bounds-baseline02.log；通过Node模块加载钩子读取git原mail.ts，未覆盖当前编辑。初版错误地使用40/53/54作资源伪道具编号，依据attrs映射修为16/17/20后重跑，采用最终统计。
- 相关357/0（4942.0473ms），mail-reward-bounds-fixed02.log；扩大957/0（19556.3055ms），mail-reward-bounds-focused01.log。覆盖坏SQL/JSON和pending、冷热、8种真实资源的assets/伪道具双路、别名合计/跨邮件累计、完整原奖、合法高余额及两入口部分SQL回滚/冷恢复。
- 完整5219/0（546837.9265ms），mail-reward-bounds-full01.log，0跳过/取消；运行时和83项专项自启动后未改。

## 原客户端进度

- 新20500/20501专库原生正常5组已通过：mail-reward-bounds/optimization-1793662387239。十二组坏SQL拒绝无写入/奖励；原邮件行只标已读，实际单领按钮满额拒绝，26秒后台保持；消费50后完整50元宝/10友情/2碎片到账。原一键满额拒绝两封，消费150后完整150元宝/20友情/4碎片到账，无附件未读保持。原强化实例、metadata和零现金/充值记录保持。
- 真正同库重启首次遇SQLite无原型行与JSON普通对象的原型差异，两个验收工具将查询行复制为普通对象后重跑，所有字段和时间比较保留。最终native03新库正常5/真正同库重启1通过：mail-reward-bounds/optimization-1793662532534。
- native01只因一键奖励弹窗原本逐封保留六条而工具误要求三条聚合失败；保持运行时原格式，修为原六条及完整总账断言。native02正常5组通过，冷模式原型比对失败；保留全部失败日志，不将其计完成。
- 原邮件套件增加独立20510/20511、显式DB/覆盖目录/输出root、真正停服同库冷模式，阅读/单领/一键/删除原断言保持；old-regression01正常通过、冷原型问题同上，old-regression02正常3/真正同库重启1通过：mail-native-regression/optimization-1793662562204。
- 已实看单领满额截图：元宝4294967295、原50/10/2附件和领取按钮及聊天浮钮保持。最终冷图已实看，元宝4294967295、三封已领取和一封无附件未读保持；页面/资源/分发异常0，四个隔离端口无监听。

证据均在server/data/runtime-verification，Windows/Node24.22.1，共享两核affinity3、Idle。持续目标active，完整验收后提交、合并后回归、核实远端，再继续下一明确缺口；长期稳定性继续暂缓。

## 下一项独立预审

mail-attachment-probe/probe-1793662737866/report.json五份SQLite复现坏JSON/null被当空附件记已领、负元宝扣余额、未知实物入包及非数组assets令列表抛异常。此为下一批附件格式边界，当前批仅经济持久/资源上限，不预称该问题已修复。

业务9752ce0，文档/资源799项0失败；主线合并bc2f915，运行时/测试/工具树一致；合并后957/0（17272.6262ms），mail-reward-bounds-merged.log。发布主线及实施分支，远端引用另行核实。
