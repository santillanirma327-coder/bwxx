# 16个洛阳礼包：真实31601入口与元宝支付

基线`3c8668c`，分支`codex/luoyang-real-gifts-20261102`，业务`91f2555`。本批补齐type19的16个SKU，未将19074候选直接注册到主线。

## 真实入口与条件来源

- 原客户端`SongliGifModel.getConfig`直接读取`luoyang_data_json.luoyang_basic`；`SongliGifCtrl`的S31601/R31601列表和R31602新礼包推送驱动原`SongliGifUi`。
- 19074属于另一套限时贩售面板，activity2701的历史rules实际使用1601..1603（type16荆州商会）。候选把16个洛阳商品放进19074没有直接来源依据，本批保持两者分别处理。
- `lev`按≥、`lev_greater`按严格>，`charge_sum`按既存真实充值金额闭区间处理；元宝消费不改变现金带。
- `dungon_tower_pass`读取`dungeon_data.baseConfig`的type1普通塔实际通关记录及配置pass层数；不读hard_tower_data困难进度或独立trial.best。普通塔第30层配置16级可进入，与30级礼包的另一触发路径相符。

## 状态与结算

- 新`luoyangGifts`按精确SKU保存首次开放时间、原表43200/86400秒期限和购买次数；查询不触发、不建档，也不刷新期限。
- 配置没有周期重开字段，本地接入采用每SKU首次达标固定窗口及配置限购，不凭空增加每日重复售卖。旧符合条件角色在登录时初始化，真实升级、普通塔胜利和普通充值在原事务中记录新增资格。
- 原客户端只读取gift_list第一项，因此按已达里程碑优先、gift_id升序展示当前一档；购买后展示下一未过期可购档。隐藏SKU即使同价也不能绕过当前展示购买。
- 商品继续扣原价×10元宝并保留全部奖励；先足额付款，再发包括元宝返还在内的奖励。商品不增加充值金额、VIP、充值日、累充或额外月卡进度。
- 完整校验商品类型/价格/条件/奖励、SQL和pending、旧luoyang购买证据；新旧存档均注册Repo纯验证器，坏JSON、数组及坏次数不回退成新礼包。
- 成功发货与次数在同一玩家事务保存，31601/31602和成功通知在提交后发送；失败没有提前弹窗或部分现金/奖励记录。

## 原客户端与验收

- 复用原送礼面板、原道具显示和原购买控制器；按钮已由第一批公共支付适配显示60..3280元宝。修复原initGif把标题组件覆盖成字符串的问题。
- 控制器换角色时清理旧洛阳礼包列表与延迟标记，保留另两类礼品族的数据，不串角色旧报价。
- 基线20项：19失败/1通过，确认缺31601及商品未开放。本批专项与相关602/0，81303.8775ms，日志`luoyang-real-related.log`。
- 覆盖全部16精确奖励、等级/现金边界、实际经验升级、实际普通塔30层战斗及其部分SQL失败回滚、普通充值切带和失败不提前弹窗、期限/冷读取、坏档、拒重及批量拒绝。
- 原客户端正常3组、真正停服同库重启3组通过，目录`server/data/runtime-verification/luoyang-gifts/optimization-1793629445060`，pageerror和失败资源均为0。
- 正常阶段建立16份各自条件的隔离测试角色，经原控制器打开31601面板并真实鼠标点击每个购买按钮，逐一核对完整17021奖励、元宝差额、次数及充值统计不变；冷阶段逐一登录同16角色核对原期限与状态，再拒绝重复购买。
- 角色等级、历史充值与既有塔史是隔离测试种子，不冒称真实人民币付款或自然游玩。真实普通充值和实际塔30层胜利触发另有服务端专项验证。
- 已实际查看1702和1717原面板截图，正确显示福利礼包、完整原奖励、60/3280元宝及12小时剩余时间；不将关闭城市场景后的底层背景计为完整城市视觉验收。
- 本批全量4151/0，437314.9678ms，日志`luoyang-real-full.log`，stderr为空。17礼包原客户端正常4组、同库重启3组通过，目录`limited-gifts/optimization-1793629835124`。首批商品原客户端正常4组、同库重启2组通过，目录`gold-products/optimization-1793630143685`。三套原生报告pageerror/失败资源均0。496个本地文档链接检查通过，node语法及CRLF感知diff检查通过。运行环境仍隔离且最多2逻辑核心、Idle优先级。

server目录复现：

```powershell
node --test --test-concurrency=1 tests/luoyangGifts.test.ts tests/clientLuoyangGifts.test.ts tests/luoyangUnavailable.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --luoyang-gifts
node tools/runOptimizationAcceptance.cjs --limited-gifts
node tools/runOptimizationAcceptance.cjs --gold-products
node tools/auditProductPaymentCatalog.cjs
```

## 后续

元宝商品路由139、普通充值12、仍待接入141，共292条；目录统计不替代各SKU购买条件和领奖闭环验收。接着核实并接入其余4种凭证，再补137个剩余商品。历史“洛阳未开放”记录是旧版本快照，当前仅未触发、隐藏、过期、已购及余额不足等情形继续拒绝。

## 合并记录

工作分支验收提交`89db64f`，合并提交`354aaa927afcd403c2a64ac5362a8a215ca27a0c`。合并后业务/测试/客户端/工具与验收分支完全一致，相关602/0，53393.081ms，日志`luoyang-real-merged.log`，stderr为空。
