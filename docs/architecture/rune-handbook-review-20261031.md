# 协作者兵符图鉴测试与诊断脚本复核（2026-10-31）

基线main 81aaed0，分支codex/rune-handbook-contract-20261031。协作者0774dfe只新增runeHandbookFc五项测试，未改产品代码，逐项在当前主线实际运行5/0、0.587秒，rune-handbook-collaborator-baseline.log。其指出的旧tools/runeFcTest.ts误报也已复现：4通过/4失败，rune-fc-tool-baseline.log。

主线已有runeHandbook.test八项，覆盖激活属性与固定战力、角色/武将/战斗一致、上阵和替补、永久性、坏或重复ID、PvP属性和保存重载；runePersistence.test又覆盖真实20910提交前可见、部分SQL写入回滚及通知失败。因此不重复引入候选全部五项，也不采纳“主线没有图鉴战力链路测试”的概括。沿用候选缺少兵符不得激活的有效断言，改用真实World和单独RuneModule，补齐九本配置中缺任意一个所需兵符的拒绝、原中文原因、SQL不变和未新增图鉴记录。避免注册所有模块时吞异常，也未重复现有全链路用例；保留协作者来源署名。

旧离线脚本有三类假设过期：佩戴兵符被当成自动取得图鉴power，完整FC差额忽略装备属性折算，任意六颗同组/越槽魂石被当成全部有效。最终脚本分别校验装备固定fight/power、显式激活的玩家图鉴、属性折算和完整FC；按真实三槽阵营构造不同组的合法魂石，同时保留同组重复/越槽不加战力的检查。配置样本一兵符一魂石的完整增加为135564＝135000固定＋564属性；激活图鉴后为156564＝151000固定＋5564属性。两者相差21000，包含图鉴16000固定及5000属性战力，未改玩法数值。

诊断脚本从自身路径定位server配置，仓库根目录node server/tools/runeFcTest.ts和server目录node tools/runeFcTest.ts均13/0，rune-fc-tool-final.log与rune-fc-tool-root.log。全程离线，不连接正式服务或打开玩家数据库。本批src/game、协议、配置和客户端资产无改动。

九项前置条件回归与原图鉴/符文持久化共51/0、0跳过、0.680秒，rune-handbook-review-tests.log。完整3087/0、0跳过、108.729秒，rune-handbook-review-full-tests.log；主线玩法未因旧诊断失败而被反向改回旧规则。

新增--rune-handbook验收选路使用19940/19941与独立目录。正常阶段直接复用既有runeHandbookBrowserAcceptance，验证原生按钮、实际HP/ATK/FC增加、原渲染行已激活、损坏金色装饰释放而有效紫色动画保留、重放及页面重新登录；再通过IPC真正停服，同库启动后使用相同角色完成武将系统初始化和原20901/20902加载，核对同样数值、原图鉴已激活渲染与重放幂等。冷脚本最初跳过原初始化只得协议恢复、空缓存面板，已按原入口修正，未改客户端数据或实现冒充通过。

最终正常5组/实际冷3组，页面/资源错误0、冷阶段原生分发错误0，rune-handbook-contract-release-native.log为NATIVE_OK；目录server/data/runtime-verification/rune-handbook-contract/optimization-1793386059168，正常rune-handbook-browser-1793386060445、冷rune-handbook-cold-browser-1793386073928。已实看可激活、激活后及重启后的“游鱼走兽”已激活画面，主城战力19096→40096，与精确21000增加一致。冷阶段保留SQL图鉴与属性，重复20910不能叠加。

19940/19941已实际绑定探测释放。提交前fetch确认协作者仍0774dfe；未整体合入其余活动/跨服候选，正式端口、库、时钟、备份不动，长期稳定性继续暂缓。下一批检查军团权威读取中的整表查找，先以同数据做对照，再决定优化范围。

发布：业务5ae63ce、合并f893680，保留dsh-migrate来源署名。合并相关51/0、2.374秒，rune-handbook-review-merged-tests.log；正式运行代码与上批主线一致。提交及合并前fetch协作者仍0774dfe，工作分支已推送；发布后核对主线及分支远端引用。
