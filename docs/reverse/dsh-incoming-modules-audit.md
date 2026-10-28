# DSH新增四模块的独立集成审查

2026-10-28，负责人Codex，分支codex/dsh-incoming-modules-audit-20261028，主线起点6b35490，待审来源origin/dsh/merge-ours-20261028的7e1562d。

原提交以真实merge保留于本审查分支，尚未合入main。范围为stopgap/halfGift/shuoyue/dsoSkin、time.ts和index注册；不能把新增协议数量或旧测试绿当作规则/经济/原生验收完成。

已核注册表596处理器、无重复。14030仍playerDuel，11101/11102仍systemSettings，14208仍arena；新增11协议归属与提交说明一致。

已读真实原BnqdCtrl/BnqdUi、DesenoActivityCtrl/DsoSkinRd及配置：19360/19361是独立无参数礼包面板/领取，客户端不引用activity_gift_snap_up_data，不能据另一个“礼包抢购”表推出每周免费发第一个礼包。DsoSkin实际价格文字为“元”、购买调用RechargeCtrl.rechargeMoney(giftId)，而迁入列表29项混用了cloth商店价格和不可用shop id；须逐项核对应真实充值商品和奖励，不展示伪可购买入口。

明确待复现：halfGift/朔月查询创建默认，朔月日期忽略world.now且按宿主日期重置，抽奖/商城未原子保存且不校验活动窗口，stopgap15005需与原膜拜日及只读一致，dsoSkin冷未加载英雄一律误报未拥有。修复和针对性经济/SQL/冷原生验收完成前，本审查分支保持待完成，main不包含这些新增模块。

初始专项10项1通过/9失败（baseline.log），已修复只读四查询、游戏上海日/next_free_time、活动窗口/95级门槛、原子SQL与延迟成功/弹窗、冷英雄读取及真实SKU价格。DSO19336只列原购买路径可支付的type34六个128元商品；1101的29个绸缎商品仍属于原12101商店路径，不混作20元现金SKU。保留原迁入模块展示/发货的永久+7天两规格，接到既有充值事务及校验，已有永久道具/永久激活拒重，提交后刷新原拥有按钮。

用户2026-10-28明确回复半价礼包规则“还没设计”。据此不采用迁入的每周免费首礼包假定：19360返回关闭/无奖励列表/已处理红点状态，19361明确未开放，不读写halfGift、不迁移旧字段。此项保留待设计状态，不记为玩法已完成。原BnqdCtrl红点独立忽略status，所以reward_status=1用于关闭红点，并非发奖或落盘。

扩大到21项时，奖池/商城奖励故障夹具最初误改records而原模块从sheet读取，未真实注入目标配置，已改sheet原入口并给坏费用用例充足元宝，避免用余额不足掩盖错误。最终新增缺奖池、坏费用、积分溢出、空商品奖励、累计次数int32等保护；实际抽奖/商城写后失败全回滚、合法重试/十连保底/观星盘不受元宝日限/皮肤充值事务拒重与冷读均验。当前22专项通过，相关75/0（related02.log）；完整及原生/真实冷尚待。

协作者分支已强制更新为79d71f9，原四模块对应重写提交5ad6e08与7e1562d五个源文件字节相同，其余新增已扩展到18模块/119协议，涉及tax/hangup/common/fighting/welfare等。当前分支保留原7e1562d祖先，只审本批四模块；最新119项余部仍排队审查，不合并到本批验证集合。main仍6b35490。

原生game01首轮1793198317984停在半周年领取鼠标前后未发19361，所有SQL/11观星盘/余额保持，截图确认弹窗处于动画时机；补1000ms稳定等待后，未领奖--resume最终正常1793198467844三项通过。真实原盘单抽/十连、元宝确认单抽、原商城格/批量确认均鼠标：观星盘11→0，元宝10000→9780，12次/元宝日计1/剩余19⁄20，积分1000→1012→912（第一商品100分）、购买累计1及奖励实际落盘。原皮肤3601鼠标走既有本地GM模拟充值128，永久23000120+7天23000121各1/VIP4，原已有按钮及重拉不改SQL；查询和待设计半周年按钮亦SQL无变化/红点false，错误/缺请求资源0。全部关键图已实看。

视觉补充：正常功能报告虽passed，但DSO卡片主图空白。查HTTP日志六条resource/icon/skinshop/<itemId>.png均为200空白占位，不能用HTTP无404代表真实资源。真实版本清单恰有六个icon/skinshop条目，对应realm+item_data.extra，例如1+10506021→110506021.png→72105bbb.png。已按真实字段修正resource，并校验六张实际PNG>50×50；原生工具追加六个实际纹理尺寸检查，待最终代码真实冷启动/截图。原单位/商品六项与清单六张相互印证；没有下载或生成替代图。正常11836（22:38:13）核双端口/命令/专库后已停止。

此次业务日明确使用world.now及上海边界，已补UTC/America/New_York宿主对比；新增time.ts保留协作者的宿主本地工具导出，本批业务不调用它，不能据其文档批量替换主线游戏日。后续迁入余部若依赖该工具须逐个核游戏时钟和重置，不把未使用的工具当已验证通用时间口径。

最终代码专项24/0、相关107/0、完整2615/0/0跳过64.74秒（full01.log）。完整后仅加强注册归属测试及整理注释；相关107项复跑覆盖。隔离29770/29771、game01.db/client01，正常1793198467844三项；实际停服同库重启1793199227289两项通过。最终冷报告六个原DsoSkinRd主图纹理均178~185×221~226，实看09-cold-owned-skin.png人物/已拥有章正常；冷抽奖12次、元宝9780、积分912、商城累计1和永久/试用各1全部恢复，重复查询与已有按钮完整SQL保持。原名文字较长时仍有标题拥挤，未扩大修改原客户端布局。正常11836及冷17304（22:53:25）均核进程/双端口/专库后退役；正式9000/9001、正式库、GM时钟未改。

复现：server目录下 `node --test tests/incomingDshAudit.test.ts tests/activity.test.ts tests/activityDrawEconomy.test.ts tests/activityCommonEconomy.test.ts tests/quickActivity.test.ts tests/welfareEconomy.test.ts`；全套 `node --test tests/*.test.ts`。原生工具 `node tools/incomingDshBrowserAcceptance.cjs`，仅未完成且确认尚未扣奖夹具可 `--resume`；已完成后真实重启相同DB再 `--cold`，不能把同进程重登作冷验收。端口29770/29771，DB_FILE=data/runtime-verification/dsh-incoming-modules-audit/game01.db，GAME_OVERRIDE_ROOT=data/runtime-verification/dsh-incoming-modules-audit/client01，GAME_WEB_ROOT=../client，BROWSER_ORIGIN=http://127.0.0.1:29770，WORLD_LEVEL=108；先按同一环境 `node tools/prepareAcceptanceClient.mjs --offline`。本机原始输出在server/data/runtime-verification/dsh-incoming-modules-audit，不提交账号/数据库/截图。

发布记录：修复9c1bab9、主线合并aa28efc，合并代码相关107/0。原来源7e1562d由merge6b3e69d保留；首批11协议已集成，协作者最新79d71f9的余部14模块/108协议仍待独立审查。
