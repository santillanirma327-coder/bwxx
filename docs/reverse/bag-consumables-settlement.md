# 普通资源包与固定礼包使用

2026-10-26，负责人Codex，分支codex/bag-consumables-audit-20261026，基于主线8401fac。业务2af7eea、原生自选判断修复092b479；沿用已注册17008，无新增协议，550处理器、0重复、静态候选213。

## 原始规则与范围

依据item_data.get_data.effect/condition/use_type、item_gift_data.@1、原生BackpackCtrl.useGoods、PropsCtrl.getIsChoiceGift、BagNorTips/BagBUseUi与仓库Python参考bag.py。

- 明确修复8种铜钱包和5种元宝包，按原effect标签/数量入真实钱包。原表还有4种银元包gold_bind，但当前LABEL_ATTR没有对应属性、角色gold_bind固定0；保留它们并回原生错误，不擅自发明属性编号、兑换元宝或扣包无收益。
- 非自选礼包原表119行：10种道具和奖励引用完整且num等于全部rule条数的固定礼包已实现；103种完整随机池另批，6行缺源道具或奖励道具，不自行补造。固定10种为三档武将经验、三档铜钱、中秋月饼、珍稀橙装套、幸运宝箱和七夕礼盒。
- 固定礼包完整发全部原条目；橙装套四部位各1，幸运宝箱藏宝图1/刷新券2/演武令2，批量按消耗箱数相乘。原Python对多rule一律随机一条会少发确定整套，本地按原num与完整配置/说明实施，不将随机池同样处理。
- 使用17008没有R17008，成功后推角色/完整背包和notice1奖励；道具消耗、钱包与全部成品同事务提交后才通知，部分SQL失败完整回滚且不弹奖。背包按指定实例移除，实物成品独立实例，保护同型号强化ID；数量、存档、原奖励和现有余额校验在消耗前完成。
- 单奖励数量不超int32；coin/gold/hero_exp新增余额不超原生角色uint32，防止数据库金额正确但界面回绕。未知/混合效果、未支持条件、随机礼包和缺奖励配置拒绝/保留；充值卡与原外观流程保留原路。
- 原生getIsChoiceGift的旧条件是group2且type3，或任意type4。因此元宝资源包type4、其他非礼包type4被错误送进空自选窗。两份实际客户端加正确括号为group2且type3/4；原74箱仍全部可识别，其他所有道具不再误入。

## 验证与失败记录

Node.js24，server目录：

- 起始15项中13失败、2通过（保留未支持道具/损坏奖励为原有安全行为）；初轮资源矩阵17种中银元4种暴露钱包无映射，明确收窄13种并补不扣包断言。普通使用专项最终17/0，包括13资源包和10固定礼包逐条批量/精确收益/冷读、整套4件、强化实例、耗尽/不足、两类SQL部分写失败、提交后才奖励、配置异常、钱包/int32/uint32溢出与4银元保留。
- 原生自选判断两份真实函数VM测试起始2/2失败；修后逐条执行整个item_data，74种原礼包真、全部其他道具及不存在道具假，2/0。`node ../tools/patch_bag_choice_client.js`连续执行两次成功，可重复修补。
- 相关`node --test tests/bagConsumables.test.ts tests/bagChoiceClient.test.ts tests/giftSelection.test.ts`34/0；完整`node --test tests/*.test.ts`最终1796/0/0跳过、62.89秒（bag-consumables-full04.log）。先前1793及1794仅为前置版本；full02在会话中断后未完成，未计最终通过。
- 专用HTTP19210/WS19211、runtime-verification/bag-consumables/game01.db及独立client覆盖目录，`node tools/bagConsumablesBrowserAcceptance.cjs`最终native03.log、bag-consumables-browser-1793011686994/report.json六组全通过，errors/nativeErrors/failedRequests均空。
- 原生真实物品“使用”按钮和批量确认：三铜钱包中使用1个得10万、两元宝包得200元宝并即时显示、两固定经验包得12万、四件橙装套和三类幸运宝箱全部实际渲染、同型号强化剑不变，冷登录逐个原生背包缓存ID/数量/等级和钱包一致、耗尽包不能再用。工具仅创建自己的隔离150级角色/道具，不改现有账号或GM时钟。
- native01因会话中断后隔离服务已退出而连接拒绝，重启后native02实际复现元宝包空选择窗并未发元宝；修客户端后native03六组通过。没有把连接失败或只发铜钱的前置轮算最终通过。实看最终200元宝和四部位橙装奖励截图，实际贴图/名称/数量可用；资源包本体缺图走现有占位机制，不阻塞本轮玩法。

复现使用新的runtime-verification/bag-consumables/专用DB、独立端口/GAME_OVERRIDE_ROOT；执行客户端补丁、prepareAcceptanceClient.mjs --offline并启动本分支服务，再同参数运行原生工具。账号、DB、抓包、图片与原始日志只留本机忽略目录。

## 协作与后续

本轮再次fetch，主线仍8401fac；协作者dsh/migrate-20261024=ff23084、dsh/time-util-20261026=f64ad98均无新推送或文件重叠。保留对方分支，未触及正式9000/9001/正式库/原账号。

当前没有宣称全部119礼包或全部17008效果已完成。下一步优先随机礼包的原始抽取规则与掉落来源、残缺配置的明确处理，再接背包碎片/养成链；4种银元需独立查证钱包合约，特权/祥瑞积分/红包仍由对应系统处理。
