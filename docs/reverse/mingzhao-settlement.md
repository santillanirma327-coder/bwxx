# 冥沼地道第一批结算审计

2026-10-25，业务2a33e40，原生工具8df86b9，codex/mingzhao-settlement-audit-20261025，基于组合280f502。仅在隔离组合验证，尚未注册主线；源码mingzhao实际对应SymbolCtrl的冥沼地道，部分旧文档误称命诏。

已复现真实败局仍扣一次挑战并增加积分、两场都沿用主布阵、保存/购买/通关无即时事务。基础掉落函数原本返回空数组，因此不是已经观察到失败得到实际物品；危险是失败仍进入发奖分支。本批关闭该路径，并修正为只有双胜扣次、记分和推进。

46/47分别使用保存的武将实例和站位，禁止重复位置/武将/队型、跨队重复、未知实例和base_id冒充；可保存尚未完成的队伍，战斗必须两支有效非空队伍。条件按客户端symbolShowAlert分别检查两队，阵营/职业读取heroBase，存活要求读取实际hero_stat。主阵容保持。初始化/登录、详情滚日滚周、买次数、存阵容、挑战、凭证读取初始化/领奖采用Player.commitMutation并延迟回包/资源通知，失败恢复内存/库和领取标记。购买严格整数价格，低于175级拒绝购买和零经验礼包；凭证坏/半有效奖励拒绝且不吞标记。

日期统一world.now及上海时区；回拨不能重新补日次数/周积分；榜单只读同区当周有效积分，不初始化缺失存档。保留原作者提交及原有缺失数值状态，没有把占位积分和空基础掉落冒称已完成玩法。

验证：

- 新mingzhaoSettlement.test.ts27项，加原八项共35/0。初始购买复现缺少钱包种子（主表gold不等于钱包），纠正后将原模块导入路径改成绝对file URL的隔离副本重跑，五个核心问题0/5，mingzhao-settlement-corrected-repro.log。原有flat阵容“成功”断言违反真实协议，改为12个武将的46/47嵌套结构；没有保留错误兼容路径。
- 含十种异常布阵、购买50/100/200和上限、凭证300幽冥果/拒重/坏奖、跨日跨周/回拨、初始化onEnter/面板/详情/战令部分落盘回滚、陈旧周榜、真实胜败和两队。全组合`node --test tests/*.test.ts`1467/0、0跳过、48.23秒，mingzhao-settlement-full.log；炎山/兵符合并同步191/0，yanshan-cycle-combination-synced.log。
- 核旧15508命令及独立dsh-integration/game.db后重启15612/server-mingzhao-settlement.log，加载2a33e40，HTTP19010/WS19011。组合无playwright-core，显式PLAYWRIGHT_MODULE指向主目录已安装依赖。初版工具误用炎山info.dt而非冥沼info，导致等候超时；纠正工具、未改生产。
- `node tools/mingzhaoBrowserAcceptance.cjs`四项通过，mingzhao-native-settlement-second.log / mingzhao-browser-1792915501174：原生双队胜利/落盘、三档买次数及第四次拒绝、榜单和实际凭证列表按钮领取300幽冥果一次/冷登录、真实败局保留次数/积分/进度且冷登录一致。errors/failedRequests空。胜利、凭证、失败三截图实看。

正式环境不动；对方仍ff23084，无新重叠推送。下一批补专属NPC/实际预览战力、基础掉落、积分/回合/凭证经验公式、原生“活动已结束”却可领取的不一致和周榜结算。缺失数值应集中可调整配置，注明本地兼容来源；尚未完成这些之前不发布整个冥沼模块。
