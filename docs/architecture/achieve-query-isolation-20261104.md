# 成就查询与系统推送隔离（2026-11-04）

负责人Codex，基线41a95ec，分支`codex/achieve-query-isolation-20261104`，业务be60eec。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；后台共享affinity3/Idle两逻辑核心，浏览器串行。

## 复现与实现

三份SQLite`achieve-query-probe/probe-1793725262046`确认健康12501从dirty1变6：缺档创建版本3与多个来源默认档，版本2迁移3，旧进度9/status0写为180/status1；随后flush实际落盘。

12501、直接pushList和系统推送先校验真实成就SQL/pending，再用既有`previewPlayer`独立投影执行原资格刷新。成就默认、版本修复、武将获取/觉醒/战法槽位观察、来源默认及状态派生均留在预览内；面板继续即时反映真实来源及合法pending。登录先刷新真实Player再发送投影，成功12503继续在原事务中持久刷新，拒绝/SQL失败原子回滚，原397成就/566奖励及原来源规则保持。

原回归两处依赖查询写回已按新契约修正：旧版本修复在面板投影可见，拒绝及flush不迁移，登录才持久迁移；荆州最高层在测试中手动降为0时，未持久的旧面板100不会反过来覆盖来源，恢复真实100后原领奖保持。部分SQL专项夹具补原角色模块默认，避免成功后原角色通知合法建档干扰领奖脏数断言；未删奖励/历史/拒重检查。

## 自动回归

- 新增`achieveQueryIsolation.test.ts`43项，含六类存档×三种读取入口、无关pending、只读SQL、缺档/旧版拒绝、三个部分写后失败、完整重试/冷拒重、四类登录持久迁移与实际pending来源。
- 最终43项对原41a95ec成就模块14通过/29失败（811.2522ms），`achieve-query-baseline02.log`；加载钩子仅替换基线成就模块，不覆盖工作树。最初同样14/29（853.7075ms），`baseline01`。
- 首轮791项中11失败：九个夹具角色默认脏数、两个旧查询写回断言；按上述契约修复后791/0（27282.5242ms），`achieve-query-focused02.log`。
- 扩大实际副本、游历、招募、九州、云游及Player/经济后台共941/0（95217.3156ms），`achieve-query-focused03.log`。
- 完整测试与合并结果收齐后追加，尚未取得的结果不计通过。

## 原客户端和真正同库重启

`node tools/runOptimizationAcceptance.cjs --achieve-query-isolation`复用成就持久工具，独立20620/20621、新SQLite/客户端覆盖目录。`achieve-query-native01.log`正常6/真正冷1通过，页面/资源/原协议派发错误均0；目录`achieve-query-isolation/optimization-1793726012267`。

原GM仅把实际等级设181并保存角色，成就SQL仍进度180；原面板及八次12501均显示181，两个拒绝请求及26秒真实后台仍保持完整成就/经济/来源账本不变。随后完整执行暖坏SQL、实际顶号saveAll、后台/设置拒绝、断线/离线及修复后pending精确重试，再以真实鼠标领取500元宝和招贤令1/100000铜钱，正常重登及真正同库重启拒重保持。

已实际查看181投影/180存档的原按钮、招贤令/10万铜钱完整原奖及真正冷修复后重复拒绝截图。

## 下一批独立预审

四份SQLite`achieve-source-probe/probe-1793726097206`确认`gameplayAchievementProgress`与`achievementProgress`坏JSON时仍可12503领取1701/1201：暖缓存遮蔽坏SQL并发完整原奖，冷读取用默认覆盖坏原文，旧达标条目继续允许领取。下一批保护两类成就进度源的真实SQL/pending、玩法更新及后台保存；其他进度源候选另验，不预称本批已完成。

原始SQLite、日志、协议与截图只保留于忽略目录`server/data/runtime-verification`。持续目标active，用户叫停前继续。

旧成就奖励上限`achieve-query-old-bounds-native01.log`正常5/真正冷1通过，目录`achieve-reward-bounds/optimization-1793726191199`。最终基线对照43项14通过/29失败；查询投影、原鼠标领奖和冷恢复均已验，完整回归仍待收齐。

完整业务be60eec：`node --test --test-concurrency=1 tests/*.test.ts`为6941/0，0跳过/取消，479932.9215ms，`achieve-query-full01.log`；启动后运行时/测试/工具未再修改。文档/资源859项0失败。

## 主线交付

业务be60eec、文档dad6f75已发布实施分支；主线合并d5b0ce1且运行时/测试/工具树一致。合并后865项相关全部通过（28394.3813ms），`achieve-query-merged01.log`，最终文档/资源862项0失败。追加本记录后发布主线并核对远端。
