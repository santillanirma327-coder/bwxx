# 背包道具出售与原子结算

2026-10-26，负责人Codex，分支codex/bag-selling-audit-20261026，基于主线e5678e6，业务f4146df。新增BagSellingModule注册17017，当前551处理器/0重复、静态候选212。

## 原始契约与规则

来源：原生BackpackCtrl.sendSellGoods/scmd17017、BagNorTips/BagSGUi，item_data.get_data.can_sell/sell_prize，以及仓库Python bag.py的17017。type2为背包出售；type1是名将，不把其ID当背包实例来删，名将解雇另批。

- 原表395种标记can_sell1，其中229种有明确原售价，按原type=gain/label/num精确结算：95种铜钱、40种元宝、83种谋略、11种上古玄铁。其余166种售价空，拒绝消耗；原生普通道具窗口本身也隐藏空售价的出售按钮。
- 请求list每项是自己的背包实例ID及正整数quantity，支持部分堆叠和多物品。重复请求ID、缺货/不存在、无售价/不可卖、损坏配置/存档和未知type拒绝整批，不静默夹数量或跳过后续错误行；不会前半批已卖、后半批未卖。
- 保守保护已穿戴、非零lev或非零exattr值的物品，需另行处理培养价值；不默默丢失强化/精炼等投入。正常绑定/未绑定道具均按原售价。此保护是本地明确策略，不声称原服会允许/禁止所有培养物品出售。
- 只处理实际存在的四种原收益label，不把未知奖励字段或空售价当0元出售。累计收益与最终钱包不超原生uint32；R17017.gold是本次元宝收益且不超int32，不把铜钱等全部塞gold字段。
- 全部指定实例扣除与四币钱包同事务保存，提交后发角色、完整背包和17017{type2,gold,id[{id,quantity}]}，quantity为本次卖掉的量；不需要额外奖励弹窗。失败只走原生17099，未发出售成功；不可卖使用真实错误1001037，缺货/不存在用原码，保存失败用2150031。

## 验证

Node24、server目录：

- 起始主线没有处理器，bag-selling-baseline01.log 16项全失败。最终`node --test tests/bagSelling.test.ts`16/0：229原售价逐条批量/精确币种/冷读、166空售价全部保留、混合币种、部分数量、原子整批失败、重复ID、非法参数/缺货、名将type拒绝、穿戴/培养保护、SQL部分wallet写失败/重试、提交后才成功、uint32/int32溢出、配置异常/重复库存及耗尽重放。
- `node --test tests/*.test.ts`完整1835/0/0跳过、58.85秒（bag-selling-full01.log）。服务端无需本轮客户端业务补丁。
- 专用HTTP19230/WS19231、runtime-verification/bag-selling/game01.db与独立client覆盖目录，`node tools/bagSellingBrowserAcceptance.cjs`，最终native02.log、bag-selling-browser-1793013787603/report.json六组全通过，errors/nativeErrors/failedRequests均空。
- 实际物品“出售”按钮打开原窗口，木剑250/件选2显示500并到账；皮肤原3000元宝；锦囊原480谋略；原神器碎片6上古玄铁，四类报价/真实钱包即时一致。空售价不显示出售按钮且直接请求拒绝；强化木剑用真实出售按钮也被拒绝并保留ID/等级；混合两物品原生协议精确分币，冷登录每个原生缓存ID/数量/等级与钱包保存，已耗尽实例再次出售拒绝。
- native01实际四币已在服务端正确到账，工具最后读ancient_iron超时；客户端内部名称是attr_assets_ancient_iron（协议字段才是ancient_iron）。更正工具读取原内部字段后native02六组通过，未将前轮超时当通过或为其修改业务。实看最终木剑500和碎片6玄铁报价图，贴图、币种、数量和金额正确。
- 工具只创建自己的150级隔离角色/出售物品/保护装备，不修改现有角色或GM时钟。原始账号/DB/抓包/截图/日志留本机忽略目录；仓库只保存工具和脱敏结论。
- 协议实际注册审计551、0重复、994发送表、671静态引用、未注册443、候选212；只减少真实17017缺口，不把166无售价或名将未接入算完成。

复现需新runtime-verification/bag-selling/专用库，独立空闲HTTP/WS/GAME_OVERRIDE_ROOT，prepareAcceptanceClient.mjs --offline并启动本分支后同参数执行工具。

## 协作与后续

本轮fetch主线仍e5678e6、协作者ff23084/f64ad98无新增推送和文件重叠；未改写对方提交或触及正式9000/9001/正式库/原账号。下一优先坐骑碎片17056、武将碎片与对应养成链；名将解雇/无售价物品的其他分解规则需另批核实，普通背包出售不代替这些机制。
