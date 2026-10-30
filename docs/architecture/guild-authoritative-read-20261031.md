# 军团权威记录按主键读取（2026-10-31）

基线main 2e2fdd5，分支codex/guild-authoritative-read-20261031。入团设置18013、招募18020、活跃领奖18026、祭祀18036/18037的四处SQL权威核对，原先调用Repo.allGuilds().find：为一个军团读取整张军团表，再在JavaScript里定位ID。军团越多，单次验证生成的无关行和序列化状态字符串越多。

Repo新增getGuild(id)，使用参数化SELECT * FROM guild WHERE guild_id=?和现有整数主键；GuildRow只提取原返回类型，没有改变列或序列化内容。四个调用点改为单条读取，成员/区服/团长、创建时间、原进度/次数/标记与缓存一致性检查及事务时序保持。未加缓存，读不到即仍拒绝；事务内可见当前SQL写入，回滚后读回原记录。启动、列表及确实需要全体数据的allGuilds仍按原顺序完整读取。

三个新增回归覆盖完整行与原全表结果一致、首/中/末ID、不存在或无效ID不误读/不写入、事务内新值与回滚/删除、修改返回快照不影响SQL和下次读取。加上四条改动路径的原回归共73/0、0跳过、1.964秒，guild-authoritative-read-focused-tests.log；原独立SQL变化拒绝、部分写入失败回滚、共享免费次数、个人每日/每周标记、时钟回拨和跨进程恢复断言都继续运行。

tools/guildLookupBench.mjs使用同一个隔离内存库同时比较未改动的allGuilds().find和新getGuild，不做不同存档或不同时期的对照。每团20成员及同样的技能、活跃、领奖和祭祀序列化状态，预热10次，7轮各40次、交替顺序，先逐字段核对目标完整行一致。结果文件server/data/runtime-verification/guild-authoritative-read-bench-1793386437512.json，控制台guild-authoritative-read-bench.log。

| 军团数 | 原读取中位毫秒/次 | 主键读取中位毫秒/次 | 该读取耗时比 | 返回行数 |
|---|---:|---:|---:|---|
| 100 | 0.2451125 | 0.0045175 | 54.26 | 100→1 |
| 1000 | 2.9285175 | 0.0052800 | 554.64 | 1000→1 |

EXPLAIN QUERY PLAN实际为SEARCH guild USING INTEGER PRIMARY KEY (rowid=?)。这是有命中记录的单次SQL读取微基准，包含结果行生成，不代表整条请求或服务器吞吐获得相同比例收益；请求还包含其他权威读取、奖励计算、SQL写入和客户端更新。本批不声称内存峰值、整体TPS或长期稳定性收益。

所有验证数据库独立，基准只使用:memory:；正式端口、库、时钟和已有备份不动，长时间稳定性继续暂缓。需要原生回归的四条路径分别复用现有设置、招募、个人祭祀及周活跃套件。设置原19880端口首次绑定被拒绝，守卫在服务启动前停止，未接管已有服务；新增--guild-settings-read专用选路19950/19951与guild-authoritative-settings目录，只有显式GUILD_AUTHORITY_AUDIT=1启用，HTTP/WS/库路径同时严格匹配。原--guild-settings的19880/19881模式保持，另三套仍用其原隔离端口。

最终完整3090/0、0跳过、102.441秒，guild-authoritative-read-full-tests.log。四条原生路径均在真正IPC停服、同库重启后继续核对，页面/资源错误0，招募/祭祀/活跃另有原生分发错误捕获且为0。日志均为guild-authoritative-read-<选项>-native.log并输出NATIVE_OK：

| 选项 | 正常/实际冷恢复 | 目录 | 正常/冷浏览器目录 |
|---|---|---|---|
| guild-settings-read | 5/5 | guild-authoritative-settings/optimization-1793387186320 | guild-settings-browser-1793387187539 / guild-settings-browser-1793387220141 |
| guild-recruit | 4/4 | guild-recruit-contract/optimization-1793387248237 | guild-recruit-browser-1793387249265 / guild-recruit-browser-1793387269687 |
| guild-fete-members | 5/4 | guild-fete-members/optimization-1793387298743 | guild-fete-members-browser-1793387299884 / guild-fete-members-browser-1793387326981 |
| guild-active-period | 4/2 | guild-active-period/optimization-1793387348518 | guild-active-period-browser-1793387349691 / guild-active-period-browser-1793387366841 |

已实看冷入团要求审批10级、招募世界三条及私聊未读、冷祭祀3050/三箱已领与12.5万铜钱、冷周活跃10已领与12万铜钱。活跃正常/冷两次均恢复隔离服时钟；本批使用的19950/19951、19910/19911、19920/19921、19930/19931已实际绑定探测释放。提交前成功fetch核实协作者仍0774dfe。

发布：业务038de39、合并8d57416，合并相关73/0、2.395秒，guild-authoritative-read-merged-tests.log。提交及合并前fetch协作者仍0774dfe；工作分支已推送，主线发布后核对远端引用。
