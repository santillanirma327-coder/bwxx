# 称号投影来源读取计数（2026-11-10）

状态：实际World/Repo隔离计数基线完成，尚未修改运行时。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`59c3187c`，持续目标active。

前批枚举候选无安全收益，未进入运行时，主线已推送且与origin/main一致。当前src仍`a53628042388aae45273ffa186ff5942ea73898d`。继续针对已通过300负载profile中的loadModule耗时，先区分实际SQL和JSON次数，不能据采样直接断言调用次数或跳过SQL来源守卫。

## 实际计数

`node data/runtime-verification/moduleReadAudit20261110.mjs`在server目录执行。只接受已通过`mixed-capacity/run-1794313916278`且已关闭checkpointed的数据库，复制到全新忽略目录，再使用实际Db（已有256项prepared statement缓存）/Repo/World；固定世界时钟为2026-11-10 12:00上海时间。源DB SHA256前后相同，副本total_changes不增、SQL完整性ok，来源和正式实例均未改。版本`59c3187c93d1e0d43550ac8716f7abeab39a116a`，目录`server/data/runtime-verification/module-read-audit/run-1794315560414`，结果`continuous-20261110-module-read-audit.json`及同名log。

计数为World.rankEntries('titles')组件投影，未运行网络登录/称号写入结算，不把它当协议登录次数或吞吐测量。

| 阶段（300角色） | 单模块get SQL | all SQL | 其中模块批读 | 模块JSON解析字符数 |
| --- | ---: | ---: | ---: | ---: |
| 首次离线投影 | 900 | 301 | 300 | 38276383（含首次配置懒加载） |
| 离线30秒缓存内再读 | 0 | 0 | 0 | 0 |
| 无数据修改但世界失效后重建 | 900 | 301 | 300 | 35805923 |
| 在线Player空模块缓存 | 900 | 301 | 300 | 35805923 |
| 在线Player暖模块缓存 | 0 | 300 | 300 | 0 |

冷读三个单模块分别为dungeon/formation/hero各300；批读是11个现有称号/战力字段。在线暖读剩余300个批SQL用于当前不存在的dgn/animalSoul/heroMethod/heroAttic/horse/rune/soulBook/部分title，现实现刻意不跨请求负缓存，必须保留后来创建模块的即时可见性。在线无标记英雄150→151时总战力211405951→211406727、还原后211405951，仍每次实际重算；各次均300个新鲜缺失模块SQL、零模块JSON解析，全部Player保持dirty=0。

## 下一候选与验收条件

先评估把**实际需要读取的hero**按需纳入既有称号批读的候选，保留原副本→阵容→英雄需求顺序，不因空阵容/先失败的阵容而提前读取英雄；原各模块校验和预览克隆、返回值隔离、坏源拒绝及修复保持。不能简单把hero永久塞进所有批字段，因为无英雄需求时arena仍会触发该批，产生不必要的读取。若调整previewPlayer的显式批读选项，默认调用保持、首次触发仅共享本次同步投影、下一请求缺失模块仍新鲜读取。

先补按需/空阵容/坏源/直接无标记成长/后创建模块/深冻结和缓存隔离回归，对照当前getter结果与实际SQL/解析次数，微基准收益不足撤回；证据支持后再相关/全量/原生暖冷和同工具活跃300，核985来源清单及真实落盘冷恢复。此候选尚未实现，117.27秒登录、969.38MiB峰值和长期容量仍未解决。
