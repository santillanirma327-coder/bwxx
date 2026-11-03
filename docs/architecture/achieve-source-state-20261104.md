# 成就进度来源持久保护（2026-11-04）

负责人Codex，基线a64d89c，分支`codex/achieve-source-state-20261104`，业务91707ae。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 复现与实现

四份真实SQLite `achieve-source-probe/probe-1793726097206`确认：`gameplayAchievementProgress`和`achievementProgress`坏JSON在暖/冷12503中仍允许原1701/1201领取；暖缓存遮蔽坏SQL，冷请求还把原文覆盖为默认来源。1701原奖为招贤令1及铜钱100000，1201原奖为武将经验10000及铜钱50000。

新增独立`achievementProgressValidation.ts`，读取之前检查玩家自有Repo的实际SQL和pending，并安装现有保存守卫。获取来源校验星级/觉醒映射和唯一合法战法槽位，玩法来源校验六类非负安全整数累计计数；允许旧字段缺失和未知metadata，不从损坏证据重新构造历史。

共享getter在默认初始化前校验；`recordHeroAcquisition`在限时礼包触发前先验证来源。成就refresh首先检查两类来源，随后才进行默认/迁移/投影；坏来源查询和登录显示原397行零进度，领奖和来源玩法事务拒绝并完整回滚，后台/断线/顶号保存不能覆盖坏SQL，修复后精确重试。

## 自动回归

- 新增`achieveSourceState.test.ts`129项，原a64d89c为0通过/129失败（1469.8432ms），`achieve-source-baseline01.log`。
- 覆盖坏JSON/null/数组/错误计数及映射/重复槽位，暖SQL、冷SQL、pending、12501/12503、五类保存入口、冷登录/修复拒重、真实来源helper及其经济事务、独立Repo和旧档metadata。
- 相关成就/玩法/客户端920/0（28495.912ms），`achieve-source-focused01.log`；扩大实际招募/获取/培养/战法/军团副本/游历/副本/九州/云游与Player/经济共1174/0（121020.8844ms），`achieve-source-focused02.log`。
- 完整及合并结果在实际收齐后追加，未收齐的项目不计通过。

## 原生与真正同库重启

从server运行`node tools/runOptimizationAcceptance.cjs --achieve-action-state`（20630/20631）和`--achieve-acquisition-state`（20640/20641），使用各自独立SQLite、客户端目录和证据目录。

玩法来源正常5/真正冷1通过，`achieve-source-action-native01.log`，目录`achieve-action-state/optimization-1793726940033`。原101及1701按钮真鼠标拒绝暖坏来源，原面板零进度；真实顶号、26秒后台、设置事务拒绝、实际断线后12秒离线都保留坏原文，修复注入行后pending精确重试；随后完整原奖只发一次，装备/付费记录/metadata保留。实际停服同库重启，冷坏来源继续保留，修复后恢复原已领和完整余额。已实看完整招贤令/铜钱弹窗及冷坏档/冷修复截图。

武将来源首轮`achieve-source-acquisition-native01.log`在完整领奖后的弹窗断言失败：工具误把配置资源item3当作协议弹窗编号，实际武将经验按原映射显示base_id13。依据`attrs.ts`及原发奖协议修正工具预期，实际武将经验到账10000不变；最终重跑结果另记。

## 下一批独立预审

四份真实SQLite `achieve-dungeon-probe/probe-1793727365707`确认，dungeon坏JSON也可在暖/冷3301和3401领奖发200元宝及50000铜钱，冷请求覆盖原文为默认。下一批验证副本来源最小必要边界，保留合法旧档迁移和原副本玩法；不预称本批已经处理。

原始SQLite、日志、协议和截图仅保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

## 收齐验证

完整业务91707ae为7070/0、0跳过/取消（517698.56ms），`achieve-source-full01.log`。测试启动后运行时/测试不变，工具仅修正弹窗预期。

武将来源最终`achieve-source-acquisition-native02.log`正常5/真正冷1通过，原页面/资源/派发错误均0，目录`achieve-acquisition-state/optimization-1793727333584`。真实武将经验1万/铜钱5万弹窗、冷坏来源零进度及冷修复截图已实看，两项重复拒绝；来源历史/元宝500/铜钱50000/武将经验10000/装备/metadata精确保留。

旧成就奖励边界`achieve-source-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793727471856`。主线合并复验及最终文档检查结果随后追加。

## 主线交付

业务91707ae、工具dee15c4/99f6373、文档1463e15已发布实施分支；主线合并f47703e，运行时/测试/工具树与实施分支一致。合并后994/0（29430.6795ms），achieve-source-merged01.log，文档/资源870项0失败。主线发布后核对远端。
