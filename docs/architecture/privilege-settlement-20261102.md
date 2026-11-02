# 特权真实购买链路与事务（2026-11-02）

负责人Codex；基线4dc1625；分支codex/privilege-settlement-20261102。Codex持续目标active。

最初复现31002保存前成功和31001默认建档；继续对照原客户端后发现业务链路错误：前五款71..75在privilege_data.loss为空，原RechargePrivilegeShopItem.buyBtn调用RechargeCtrl.rechargeMoney(id)，实际走12302的charge_data.type7；服务端没有type7发货，原按钮付款后缺失特权。伪造31002却能免费领这五款。101/102的原buyBtnGroup才发送31002，消耗980/1980元宝。这份依据同时来自reference/third-party/main.beautified.js第141620段及实际原客户端按钮，未把本地便利注释当作商品规则。

本批将type7接入共享特权校验和发货，先按精确商品ID、配置等级、周期额度和期限校验，再累计真实模拟充值金额/VIP，发放本款奖励与权益；失败全部回滚。31002仅受理配置的元宝款，拒绝伪造免费取得71..75。两条购买路共用同一权益和次数存档，保留既有按day桶限购及101/102永久限购一次规则。客户端模拟充值关闭限制仍由原12302外层执行，未接真实支付。

31002也进入Player事务，拒绝回滚默认/待保存状态，原成功31002/31001及货币/背包通知延至提交后；保存失败只回失败，可完整重试。31001用独立预览和持久充值记录校验，不默认建档、不保存pending。限购、期限和列表共用游戏时钟；权威校验配置lev。期限续期超int32、非法day/limit/lev配置或坏wallet/bag/recharge记录均拒绝，不借截断制造永久特权。

七款配置费用/奖励/到期时间逐字段核对，付费71..75按30/68/30/68/68元商品入账，元宝款101/102扣980/1980；永久到期沿用2147483647，未改成会被现有hasPrivilege视为过期的-1。未设计的新玩法和其他VIP协议不在本批。

27项新增测试包含七商品真实路线、付费/元宝两种部分SQL故障重试和拒重、查询/首次拒绝不建档、等级、游戏时间周期/到期、配置异常、int32续期、九种依赖坏SQL、冷读/pending及伪造免费入口。回放4dc1625原recharge.ts的最终27项全部失败，日志privilege-baseline.log；修复相关395/0（3096.4785ms），日志privilege-release-focused.log。首版只修31002，核对真实客户端后已扩展并重写测试为真正付费路线；早期privilege-full.log不代表最终type7版本，最终完整见privilege-release-full.log。

Windows/Node.js24.22.1，在server目录：

```powershell
node --test tests/privilegeSettlement.test.ts tests/rechargeStateBoundaries.test.ts tests/vipUpgradeEconomy.test.ts tests/vipInfoIsolation.test.ts tests/welfareEconomy.test.ts tests/activityCommonEconomy.test.ts tests/welfareDependencyState.test.ts tests/welfareQueryBoundaries.test.ts tests/welfareDurableState.test.ts tests/snapupSkuIdentity.test.ts tests/welfareRejectionBoundaries.test.ts tests/incomingDshAudit.test.ts tests/activityCommonReadBoundaries.test.ts
npm.cmd test
node tools/runOptimizationAcceptance.cjs --privilege
```

原生使用独立20160/20161、privilege-settlement新库及客户端覆盖。真实鼠标点击原71付费按钮和101元宝按钮，不以直接发送请求代替购买动作；随后直接构造请求验证伪造/重复拒绝。实际停服同库重启核对四经济模块，原永久款购买按钮隐藏，31001前后SQL数据与updated_at一致。原始账号/数据库/截图仅存本机忽略目录data/runtime-verification，最终结果补下方。

下一批继续VIP其余入口的坏SQL保护及协作者候选。正式实例/存档、时钟、备份不动，长期稳定性暂缓。

业务4f9b103；最终完整3714/0/0跳过（151016.783ms），日志privilege-release-full.log。原生正常6项/实际冷5项通过，NATIVE_OK，日志privilege-native.log，目录privilege-settlement/optimization-1793590480266。两张永久礼包原界面截图已实看，原购买按钮隐藏；正常图在当日18元奖领取前、冷图在已保存最终状态后，顶栏差额对应后续正常领奖，冷四模块与最终fixture逐字段一致。页面/资源错误0。fetch协作者仍ac98e01。

主线合并797c5ea；合并后运行时/测试/工具与被测分支差异为空，相关395/0（6766.388ms），日志privilege-merged.log。
