# 背包自选礼包结算与原生验收

2026-11-02 补充持久 bag/wallet 与 pending 保护：业务924141f、合并b5380c8，相关及合并79/0、完整3796/0、原生正常6/真正停服同库重启1通过；本次新增坏SQL缓存遮蔽与原生鼠标验收，见[最新边界记录](../architecture/gift-selection-state-20261102.md)。以下为原始实现的历史记录。

2026-10-26，负责人Codex，独立分支codex/gift-selection-audit-20261026，基于主线3c0caba，业务0f7629b。新增GiftSelectionModule注册17037；完整550处理器、0重复、静态候选213。

## 来源与行为

依据原生BackpackCtrl.getIGiftData/useGoods/send17037、BagGfSUi/BagGIRen、item_data.get_data.select_items，以及reference/python-server/systems/bag.py的17037。原表74种自选礼包、667个选项全部沿用，涵盖锦囊、神兵、武将碎片、资源及其他原配置道具。

- 请求id是自己的背包实例编号，select_id是该礼包包含的item_id，num是消耗礼包数量。预览id=0不能领取，不能跨礼包选择、传数量/绑定或奖励值来改原奖励。
- 绑定和单份奖励数量来自原选项，批量精确相乘，只发所选一项。原Python对不足/无效批量静默夹紧且错误code=0，本地明确拒绝，使用原表真实错误码；int16数量、int32奖励数量和钱包安全整数越界在消耗前拒绝。
- 74种均为group2/type3或4/use_type1、condition空；不额外把item_data.lev当作原合约没有的角色开箱等级门槛，所得装备自身的穿戴门槛仍由原系统管理。未来非空条件先拒绝，不绕过未支持限制。
- 资源伪道具走真实钱包（包括铜钱、武将经验、器魂等），不塞背包；实物奖励独立新实例，不把成品并入原有强化装备。礼包只移除指定实例，损坏的重复实例/next_id回退拒绝执行。
- 礼包消耗、奖励与钱包同SQLite事务保存；提交后发角色/完整背包、17037成功关闭原选择框，再notice1显示奖励。部分SQL失败回滚内存和数据库，不发成功/奖励，重试有效。重复请求在礼包耗尽后拒绝；尚有库存时再次使用是正常新兑换。

## 验证

Node.js24、server目录：

- 起始未注册17037，gift-selection-baseline01.log 15项全部失败。专项最终`node --test tests/giftSelection.test.ts`15/0（focused02），含74箱667选项逐条实际兑换/精确收益/冷读矩阵、单件/批量/耗尽拒重、越权选项、错误参数/不足、资源路由、强化实例保护、SQL部分保存回滚/重试、成功前已落盘、损坏存档与大数量/钱包溢出。focused01的7失败来自测试会话漏world依赖，补完整真实会话后通过；未把夹具失败写成业务已通过。
- `node --test tests/*.test.ts`完整1777/0/0跳过、62.01秒，gift-selection-full01.log。业务版本0f7629b，之后仅入口缩进/验收工具和文档整理。
- 独立HTTP19200/WS19201、runtime-verification/gift-selection/game01.db、专用client覆盖目录，执行`node tools/giftSelectionBrowserAcceptance.cjs`。native01五组通过，native02进一步核冷登录原生背包缓存每个最终ID/数量/等级及真实铜钱显示；最终gift-selection-browser-1792998830490/report.json五组通过，errors/nativeErrors/failedRequests均空。
- 原生实际勾选复选框/批量数量/确认按钮：两箱换100个指定阵营碎片、两材料箱换500万铜钱、阵营过滤神兵箱换指定神兵；选择框关闭，奖励窗口实际显示精确所选物品/数量。另验任意奖励ID拒绝，强化同型号神兵完整保留，冷登录耗尽实例及预览id=0再次请求拒绝。实看神兵选择框和500万奖励截图，物品贴图、名称、选中状态与数量可用。
- 工具只创建自己的隔离150级角色和三种材料箱/保护实例，不操作既有账号/GM时钟；账号、数据库、抓包、图片、原始日志仅在本机忽略目录。准备新gift-selection专用库及空闲端口/覆盖目录，`node tools/prepareAcceptanceClient.mjs --offline`后启服务，再同参数运行工具。
- 协议审计实际550注册、0重复、994发送表/671静态引用、未注册444、候选213。候选只用于后续排查，不代表全部入口可达。

## 协作与剩余

本轮fetch仍为主线3c0caba、协作者迁移ff23084及时间工具f64ad98，无新增推送和重叠文件；未合入未审分支、改写对方提交或触及正式9000/9001与原账号。

非自选礼包/随机礼包119行item_gift_data、普通资源包使用17008、锦囊/坐骑等合成和其余养成继续另批核验。自选礼包完成不代表这些原有使用入口已完整；下一优先普通道具使用及背包碎片到养成的收益链。
