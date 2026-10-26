# 战马碎片合成、独立实例与原生养成入口

2026-10-26，负责人Codex，codex/horse-fragment-audit-20261026，基于主线030e5c4。业务6597f75、客户端e77e400；新增HorseFragmentModule注册17056，552处理器/0重复、静态候选211。

## 原始契约与数据

来源：BackpackCtrl.sd17056/rv17056、BagDbTipsUi/BagDbComUi、comb_data#7完整15条、item_data gp32碎片/gp31战马、hero_horse_data的本体/wear/key配置，以及既有grantHorse和战马生命周期。

- pieces_bid是碎片base_id，不是背包实例或客户端目标马；num是合成匹数。原表分别每匹20/30/80碎片，产物严格用原horse_id，角色需达到open_lev140与原碎片等级；不添加铜钱、元宝或随机费用。
- 同base的全部可用背包堆叠共同支付，绑定优先；不足拒整批，不静默少合。穿戴引用、非零lev/exattr的材料保护，损坏/重复ID与next_id回退拒绝。
- 每匹马单独调用原grantHorse，num1、独立ID，原hrsLv9/hrsStar10/hrsStg14初值0，默认绑定；新马不并入已培养的同型号实例。批量数量必须在原S17056正int16范围内，所有新ID和合成后背包容量预先校验。
- 原R17000.volume为int16，既有payload为BAG_VOLUME200+实例数，所以新独立实例最多使实际实例数达到32567；完全耗尽的碎片格会先释放，正好边界可用，不扣碎片后才发现回包容量溢出。BAG_VOLUME仅导出供同源计算，原值未改。
- 材料移除、新马和相关存档同事务提交；成功后推角色/完整背包/17056成功及notice1即时原奖励。原界面没有17050那套结束动画，未错误使用notice7。部分SQL失败回滚材料/ID/马和内存，无成功或奖励，重试可正常合成。
- 原生碎片批量框仅对gp32把可合数量封顶32767，保持其他碎片类型及原库存显示，避免大库存把num编码成负数或绕回小值。服务端仍检查真实可用材料/容量，不依赖客户端。

## 验证

Node24，server目录：

- 初始没有17056处理器，horse-fragment-baseline01.log 17项全失败。业务最终18/0：15条原配方逐条两匹批量/精确碎片/独立ID/冷读矩阵、140门槛、原生参数、分堆绑定优先、旧培养马保护、异常/引用材料、SQL部分写回滚/重试、提交后才成功/奖励、耗尽拒重、配置/ID错误、实时图鉴资格、真实穿戴引用、无虚构收费、int16容量拒绝及耗尽格回收边界只读规划。
- 两份客户端实际setData函数VM起始2/2失败，修后2/0；分别核百万碎片按协议封32767、20/30/80比例、小量和其他武将碎片不受误改。`node ../tools/patch_horse_fragment_client.js`连续执行两次成功，检查17056.num确为int16后才补丁。
- `node --test tests/horseFragment*.test.ts`20/0；完整`node --test tests/*.test.ts`1855/0/0跳过、70.50秒（horse-fragment-full01.log）。
- 独立HTTP19240/WS19241、runtime-verification/horse-fragment/game01.db及专用client覆盖目录，`node tools/horseFragmentBrowserAcceptance.cjs`，native01六组通过，horse-fragment-browser-1793018154181/report.json，errors/nativeErrors/failedRequests均空。
- 原生真实碎片详情“合成”按钮/数量框：45片按20一组得两匹惊帆、剩5片；原20单匹快捷入口得乌兔；80片得紫骍追电。新马ID独立/各1、三培养属性0，旧9级2星1阶同型马完整保留，不扣钱包；真实图鉴首对出现可用“激活”按钮，仍未领取；一匹新马通过原生穿戴控制器上阵、实际英雄战力增加并打开原培养面板；不足/耗尽不能重发，冷登录恢复精确原生缓存/穿戴引用和未领取图鉴状态。
- 既有穿戴saveEquipment事务沿用，本轮验证其与新实例的衔接，不改写原穿戴/培养规则。图鉴此轮只验证资格/实际按钮，未把图鉴领奖保存一致性当已修；该项下一批继续审查。
- 实看最终图鉴的两马贴图/激活按钮和新马0级培养界面/实际战力，已有可用贴图。工具只创建自己的150级角色、三种碎片和保护马，不改已有账号或GM时钟。账号/DB/抓包/图/原始日志仅本机忽略目录。

复现使用新的runtime-verification/horse-fragment/专用DB、独立空闲端口/GAME_OVERRIDE_ROOT，先执行客户端补丁及prepareAcceptanceClient.mjs --offline，启动本分支后同参数跑原生工具。旧horse-protocols中20065误记马批量升级已一并纠正，真实为seal天命，战马升级是20059。

## 协作与后续

fetch主线仍030e5c4，协作者ff23084/f64ad98无新增推送或重叠；未改写对方提交或触及正式9000/9001/原账号。下一优先战马图鉴领奖事务/即时刷新与持久属性，再推进剩余锦囊合成/养成链；不把15配方完成等同于所有战马或全游戏均无缺陷。
