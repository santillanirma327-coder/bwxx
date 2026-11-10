# 原生神器分解31305（2026-11-11）

状态：已合main，合并 `57c45d3b`。负责人Codex，分支 `codex/continuous-capacity-20261110`，起点 `a8006a52`，业务 `7efda268`，src树 `303f6c4cb0baf6ce7f3c9f3509e95221333fef5a` 与验收分支一致。最终目标补齐8827已有内容并达到同等可玩性；本批补真实原生养成回收入口。

实际注册审查610处理器/0重复，31305缺失。原客户端 `GACtrl.showGAResUi → openGResRewUi → resRedUiClick → send31305` 有完整选择/奖励预览/确认链，最多8个去重仓库身份。`getLsByUiType(animalList)` 排除上阵/协阵身份；`gReward` 读取原 `god_animal_data#1.soul_score`、#3当前等级return、#4当前星级return和num（仅上古玄铁62乘num），幻形另返#9材料。不套用500元宝重生费用，不把原物分解为碎片。

当前主线神器仓库使用主身份base_id和备用身份500000000+base_id，备用行是未培养副本；原客户端按唯一id选择一行一次，分解不能将备用行全部quantity误消耗，也不能重复计算bag/owned镜像。主身份被上阵或协阵引用时保护；备用副本可回收且保留主身份培养。

计划先以真实Repo/公开注册入口补失败回归，再接原经济事务、返还/上限与原生仓库刷新。验收覆盖原奖励/培养返还、镜像库存、主/备用同选、非法列表、坏来源、部分写入回滚、领取/耗尽重复、真正同库冷恢复及真实鼠标预览确认；正式环境不在范围内。

## 实现

新增 `artifactDismantle.ts` 计划/结算服务，ArtifactModule注册31305。真实SQL和pending神器库存/培养身份、背包和钱包分别校验；在同一持久事务内核完整选择、排除上阵/协阵主身份、从原配置生成全部返还，再统一消耗与发奖。按现行仓库投影，一个备用id只消耗一个未培养副本；主/备用同选各一次，bag/owned取镜像最大值而不相加。选主件后剩余副本保留并清除已返还培养；选备用时主培养与引用保持，图鉴激活和metadata不变。

拒绝空、超过8项、重复、非整数/字符串/未知身份与部分无效列表，坏JSON/结构、配置缺失/部分缺奖和发奖后钱包uint32/材料signed int32越界不消耗库存。SQL部分写入异常完整回滚，成功先落盘，再推原storage4全量、图鉴和角色余额、奖励及31305响应。没有改客户端或原价格/奖励配置。

原生来源与重建边界：玄铁、培养和幻形返还比例来自原客户端/配置；base_id及500000000偏移备用身份是本仓库既有仓库适配，不能称8827原始实例模型。源代码位置为原 `main.beautified.js` 13253–13274、13657–13682、14233–14324、14400–14516；仅仓库文档定位使用行段，不依赖旧Python注释推断。

## 自动回归

`node --test --test-reporter=tap tests/artifactDismantle.test.ts` 初始29项全部因缺真实31305处理器失败（503.6396ms，`continuous-20261111-artifact-dismantle-baseline.log`），实现后29/0；最终扩大38/0（773.3724ms，`...-expanded.log`），含全部11种原神器、原8件混色整批、橙色幻形返还、实际uint32钱包精确边界、配置缺损与旧镜像。

相关命令 `node --test --test-reporter=tap tests/artifact*.test.ts tests/generalEconomy.test.ts tests/heroMethodEconomy.test.ts tests/horseEconomy.test.ts` 最终 **792/792通过**（6330.3089ms，`continuous-20261111-artifact-dismantle-related-final.log`）。完整 `node --test --test-reporter=tap tests/*.test.ts` **13933/13933通过，0跳过**（132250.9269ms，`continuous-20261111-artifact-dismantle-full.log`）。所有原始日志在本机忽略的 `server/data/runtime-verification/`。

## 原生暖态及真实停服同库冷恢复

`node tools/runOptimizationAcceptance.cjs --artifact-dismantle` 使用21290/21291、独立SQLite/客户端/输出；最终 `continuous-20261111-artifact-dismantle-native-final.log` 完整NATIVE_OK，目录 `artifact-dismantle/optimization-1794328090931`。暖3项/真实停服同库冷2项，两个report passed、page/native/request错误均空、SQLite integrity_check=ok，服务最终正常退出。

- 原回收列表不包含上阵及协阵神器；实际鼠标选择8级2星翠竹杖，原预览精确480玄铁/5600锻器石/30元魂。坏SQL下真实确认按钮拒绝；修复后同客户端重试原按钮，实际返还完全一致、无碎片/元宝费用，库存3→2且培养重置。
- 原备用行真实选择/预览/确认，仅消耗一个未培养副本并发120玄铁，库存2→1；客户端RoleInfo/背包精确600玄铁、5600锻器石、30元魂、600元宝。
- 实际停服重启后同角色库存、培养和返还保持；原按钮继续回收最后翠竹杖120和焚海珠720玄铁，耗尽重复请求拒绝。界面可回收0件，上阵/协阵及图鉴保持，客户端和SQL最终均1440玄铁、5600锻器石、30元魂、600元宝。

最终暖预览及冷0件截图已实际查看；前一完整native2同样通过。首轮native工具直接跳入回收页时尚未取得原31301上阵数据，因而保护列表断言失败；改用原发送器查询并等待真实客户端消费后再打开界面，仅修工具初始化，没有放宽断言或改生产规则。未把首轮失败当通过。

当前实际注册611、无重复，补齐一条可达养成入口不等于剩余玩法全部完成。持续目标active，正式9000/9001、正式库、系统时钟及启动参数未改。

合并后相同相关命令792/792通过（4346.5963ms，`continuous-20261111-artifact-dismantle-postmerge.log`），src树一致；只读协议审查611处理器/0重复、167静态候选。

下一批独立四份SQLite/真实World/公开31402已确认：实际SQL免费/元宝次数已用完、坏JSON、负免费计数，或pending字符串抽取游标，暖缓存仍成功单抽发道具，sourceOverwritten=true。脚本 `artifactSearchProbe20261111.mjs`、日志 `continuous-20261111-artifact-search-probe.log`、目录 `artifact-search-probe-1794328585819/report.json`，均在本机忽略目录；此次只复现、未改变搜寻业务。后续先保护搜寻自身来源/日额度/游标与库存，原周期间隔和抽奖规则另按原代码核实，不能把本批分解验收当作搜寻来源已完整保护。
