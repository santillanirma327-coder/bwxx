# 日常任务自身持久存档保护（2026-11-03）

负责人Codex，基线0870437，分支`codex/daily-durable-state-20261103`，业务ee35dc6，工具时序补强cc48906。正式9000/9001、玩家数据、系统/游戏时钟及备份不动；验证共享affinity3/Idle，浏览器串行。

## 已确认的问题与实现

- 前批`daily-state-probe/probe-1793714348138`及本轮`daily-state-probe/probe-1793719190570`各三份独立SQLite确认：暖缓存下任务10与宝箱1仍成功发奖并覆盖SQL坏JSON；冷30501把坏原文当缺档，flush写回默认日常记录。
- `dailyTaskValidation.ts`校验实际记录结构、日历日期、任务编号/uint16进度/0..2状态、四档0-based宝箱索引及拒重。允许旧档缺少tasks/boxes/day与空日期，保留未知metadata；原日常规则、奖励、UTC+8日界和向后时钟保护保持。
- `Player.readValidated`使用玩家自己的Repo，在读默认值前安装已有Repo保存校验器，分别检查真实SQL和pending，不创建默认档。不能依赖模块单例缓存的world/Repo：真实玩法的跨夹具/离线生命周期可能仍持有之前world，相关回归曾暴露10项错误，已改为按实际Player归属读取。
- 日常helper、登录、30501、30503/30504和真实任务进度均受保护；坏SQL不能被健康缓存遮蔽，坏pending不能替代正常SQL。查询保留原16任务/四箱的协议形状，安全显示0进度/不可领取；坏档不假装已经领奖，领取明确拒绝并记录错误。
- 已安装的Repo守卫同时覆盖flush/saveAll、附带事务、批量保存、实际定时器、断线、顶号和切换角色；SQL修复后可精确保存原合法pending，不发送部分原奖。

## 自动回归

- 最终132专项对原0870437日常模块为3通过/129失败（1909.4911ms），`daily-durable-baseline04.log`；同步加载钩子只替换基线模块源码，没有覆盖工作树。首次125专项为1通过/124失败（1414.7937ms），`daily-durable-baseline02.log`；131中间版3/128（999.1213ms）。132项包含冷热SQL/pending、坏JSON/null/数组、错误领取字段、过期坏记录、后台与部分SQL失败、实际顶号/切换/断线、独立Player及跨world仓库归属，最后新增稀疏宝箱数组不能发奖/写出null坏记录。
- 最小日常相关176/0（2551.0493ms），`daily-durable-focused01.log`；扩大到过关斩将、云游等时263项中10项失败，定位为单例world的旧Repo归属，修复后263/0（46917.7751ms），`daily-durable-focused03.log`。
- 131专项加日常奖励、日常事务、经济后台和Player事务共253/0（4218.4485ms），`daily-durable-focused04.log`；补稀疏列表后最终254/0（3338.2786ms），`daily-durable-focused05.log`。
- 第一轮完整`node --test --test-concurrency=1 tests/*.test.ts`为6127/0，0跳过/取消，418730.5294ms，`daily-durable-full01.log`。随后增加稀疏列表防护及一项回归，最终业务ee35dc6按相同命令重跑完整6128/0，0跳过/取消，458135.7606ms，`daily-durable-full02.log`；运行时/132专项未再修改，之后仅有工具偏好时序补强。

## 原生及同库重启

- 新套件`node tools/runOptimizationAcceptance.cjs --daily-durable-state`，独立20580/20581及新SQLite/客户端覆盖目录。`daily-durable-native02.log`正常5/真正冷1通过，目录`daily-durable-state/optimization-1793719893117`，页面/资源/原协议派发错误均0。
- 原任务10/首箱按钮实际鼠标点击，在暖SQL坏JSON下明确拒绝且不发奖励；30501保持16行但清除可领取显示。实际第二客户端顶号saveAll失败，26秒后台与设置事务不覆盖；原连接关闭及12秒离线后原文仍在。仅恢复注入行后，后台精确重试原pending，不额外发奖。
- 修复后实际鼠标领任务10和首箱，原弹窗完整显示40000铜钱/10活跃度及20元宝/10000铜钱；总账准确增加50000铜钱和20元宝，背包/充值/metadata不变，重复拒绝，普通重登保持。
- runner实际停服后同库重开，先再次注入坏JSON，再以冷角色登录/查询/领奖确认原文保持，修复后精确恢复原领奖标记、余额及metadata，重复请求不增奖。
- `native01`的业务步骤截图已生成，但报告写入遇到原协议int64的BigInt而未完成报告/清理，不能计通过；工具改用BigInt序列化并确保finally关闭浏览器，已仅清理核实属于该工具的进程树。最终native02完整重跑，正式实例无操作。

- 旧日常奖励上限套件`daily-durable-old-rewards-native01.log`正常6/真正冷1通过，`daily-reward-bounds/optimization-1793720349699`，全部四箱、资源上限及原奖励继续有效。已实际查看新套件最终native02的40000铜钱/10活跃度、首箱20元宝/10000铜钱、坏档面板以及同库冷坏档和修复后100/100及已领取截图。
- 最终复跑`native03`在偏好比较处失败：原客户端初进场异步保存标准music/sound/rfScale，在取早期快照后合法改变了systemSettings；不是本次被拒绝的设置事务提交。工具改为在实际顶号saveAll失败后、待测设置拒绝前取快照，使用原偏好字段；cc48906，仅工具改动。最终`daily-durable-native04.log`正常5/真正冷1通过，目录`daily-durable-state/optimization-1793720884850`，页面/资源/原协议派发错误均0；最终任务/首箱全奖、冷坏档及修复后已领四张截图已实际查看。

业务ee35dc6、工具cc48906、文档7fdeb9d、主线合并560fabc；实施分支已发布。合并后运行时/测试/工具树一致，254项相关回归全部通过（3197.7543ms），日志`daily-durable-merged01.log`；文档/资源835项0失败。更新记录后发布主线并核对远端。

健康30501仍沿用旧默认创建/跨日修复，拒绝请求的默认/跨日隔离另作下一批，不预称本批已完成。

## 下一批独立预审

`daily-query-probe/probe-1793720784680`五份SQLite确认：缺档查询创建默认日常，旧日查询清空任务/宝箱并推进日期，当日查询把status0变1；跨日任务10未完成拒绝及宝箱99不存在拒绝同样留下日期/任务重置。五类请求本身未直接写SQL，但均将日常标脏（从已有无关pending的1变2），之后flush实际覆盖。下一批修健康查询预览和拒绝请求回滚，登录及真实进度继续负责持久日界变更。

原始DB、日志、抓包和截图只保留于忽略目录`server/data/runtime-verification`。
