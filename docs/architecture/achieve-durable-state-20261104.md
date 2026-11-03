# 成就自身持久存档保护（2026-11-04）

负责人Codex，基线263eace，分支`codex/achieve-durable-state-20261104`，业务675b869。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 已复现问题与实现

前批四份有效SQLite`achieve-state-probe/probe-1793724275516`确认：成就自身坏JSON在暖/冷12503中被覆盖并发原500元宝，冷12501+flush写成默认档，后台合法pending也覆盖坏SQL。错误cwd、无配置的探针不计证据。

新增独立`achieveValidation.ts`，校验真实结构、版本、正int32条目编号、非负安全整数进度和0..2状态；允许旧档缺少entries/version，保留未知metadata和合法高进度。进度的传输上限/展示另案，本批不追溯拒绝安全整数旧进度。helper在填默认之前调用玩家自有Repo的`readValidated`，独立检查SQL与pending并安装现有Repo保存守卫。

12503原事务在刷新资格前读取保护；12501、系统推送和登录先检查持久证据，坏档返回原397行0进度/不可领取，不假装已领取，原坏SQL不动。report和GM共享helper也受保护。保存守卫共同覆盖flush/saveAll、附带事务、批量保存、实际后台、断线、顶号及切角色，修复后保留pending精确重试。

登录原先连续refresh两次，改为统一走pushList；原资格来源及正常刷新仍保持。一个原get/set-only成就夹具补只读校验接口，实际生产Player不走兼容绕过。

## 自动回归

- 新增`achieveDurableState.test.ts`118项，对原263eace直接运行1通过/117失败（1427.49ms），`achieve-durable-baseline01.log`。
- 14种坏JSON/null/数组/错误版本、条目编号/进度/领取状态，暖SQL、冷SQL和pending的查询/领奖、全部坏档登录；后台五类保存、report经济回滚、SQL修复/合法pending拒重、缺字段旧档、独立Repo helper、实际World定时器/断线/顶号/切角色。
- 与原成就、玩法、客户端及595奖励边界共748/0（26568.0557ms），`achieve-durable-focused01.log`；扩大实际副本、游历、招募、九州、云游及Player/经济后台共898/0（93471.0601ms），`achieve-durable-focused02.log`。
- 完整测试与合并结果收齐后追加，尚未取得的结果不计通过。

## 原生与真正同库重启

`node tools/runOptimizationAcceptance.cjs --achieve-durable-state`使用独立20610/20611、新SQLite/客户端覆盖目录。`achieve-durable-native01.log`正常5/真正冷1通过，页面/资源/原协议派发错误均0；目录`achieve-durable-state/optimization-1793725039027`。

原101与1701按钮真实鼠标点击，暖坏JSON明确拒绝，没有部分奖励；原397行面板转0进度/不可领取。真实第二客户端顶号saveAll失败，26秒后台和设置事务均保留坏原文；真实断线后12秒离线仍保持，恢复注入行后离线pending精确保存。随后原按钮完整发500元宝及招贤令1/100000铜钱，原装备、来源历史、付费记录和metadata不变，两项重复拒绝，普通重登保持。

runner实际停服后同库重开，登录前注入坏JSON，冷登录/查询/两个领奖均保留原文；原面板0进度，修复原行后恢复两项已领、精确余额和道具，重复不发奖。已实际查看500元宝、招贤令/10万铜钱、冷坏档和冷修复后原截图。

旧成就奖励上限套件`achieve-durable-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793725200850`。

## 下一批独立预审

三份SQLite`achieve-query-probe/probe-1793725262046`确认健康12501仍把dirty从1变6：缺档查询创建版本3和进度，版本2查询迁移3，当日进度9/status0查询写为180/status1；随后flush实际落盘。下一批使用独立预览投影，登录与成功玩法/领奖继续持久刷新；不预称本批已处理查询写入。

原始SQLite、日志、协议和截图只保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

完整业务675b869：`node --test --test-concurrency=1 tests/*.test.ts`为6898/0，0跳过/取消，461906.6598ms，`achieve-durable-full01.log`；测试启动后运行时/测试/工具未再修改。文档/资源853项0失败。

## 主线交付

业务675b869、文档0dec2cb已发布实施分支；主线合并f3a6255且运行时/测试/工具树一致。合并后822项相关全部通过（27540.0953ms），`achieve-durable-merged01.log`，最终文档/资源856项0失败。追加本记录后发布主线并核对远端。
