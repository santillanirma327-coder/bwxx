# 好友真实离线时刻与会话归属

2026-10-28，负责人Codex，分支codex/logout-presence-time-20261028，起点542ce24。

业务7f5ff12，合入0fbe8a5。

合并后会话/好友/在线礼物/全部排行榜164项通过、0失败，logout-presence-merged01.log。

role.last_logout_at已有表列和Repo更新能力，但真实断线没有写入，11801等好友资料的online_time只能沿用last_login_at。此批仅修实际拥有角色的会话离开时间，沿用登录的真实UTC epoch秒（不使用GM偏移）；保存失败保留原时刻并在心跳/停服重试，旧会话及重复cleanup不能覆盖新会话。好友只读查询在待保存期间呈现真实离线事件，不借查询执行写入。补事务写后失败、重连/顶号/切换、真实双客户端及实际同库重启验收。独立HTTP19590/WS19591、runtime-verification/logout-presence/game01.db/client01，不碰正式环境。

## 实现与失败边界

- World.removeOnline仅当在线表仍属于该Session才记录断线；真实epoch秒与last_login_at同口径，不使用world.now的GM偏移。成功后同步SQL与玩家行，重复cleanup和陈旧连接不再覆盖。
- 单独事务更新last_logout_at，写后异常也回滚SQL。失败保留原事件时刻，每角色仅保留最新断线，原10秒心跳和stop重试；stop将离线时刻未保存计为失败，不再只检查模块保存队列。
- 好友资料只读合入待保存离线时刻；查询不触发重试、不写模块或关系图。登录同时同步真实玩家行的last_login_at，重连期间重试旧断线不会让当前在线资料沿用旧登录时间。
- 模块落盘失败仍保留原有unsavedPlayers机制，且不阻止实际断线记录；不修改经济/在线礼物累计或排名排序。进程突然终止且数据库持续不可写时，内存待重试时间仍无法凭空恢复，本批不宣称崩溃恢复日志已实现。

## 自动回归

tests/logoutPresence.test.ts七项在起点全部失败，修后7/0：真实时钟/重复清理、旧session、write-after事务回滚/查询只读/原时刻重试、模块保存失败独立记录、更新断线覆盖旧失败、真实心跳重试与在线登录不回退、同socket换角/顶号。相关coreSafety/好友/在线礼物/排行榜72/0，data/runtime-verification/logout-presence-related02.log；心跳补强专项logout-presence-heartbeat01.log为7/0。静态仍585处理器/0重复、184候选/409未注册，交付预检222/0。

最终完整node --test tests/*.test.ts：2395通过/0失败/0跳过，76.07秒，data/runtime-verification/logout-presence-full02.log；同一生产代码先前full01为2395/0，后将重试断言强化到真实World.tick再跑full02。

## 双原生与实际重启

在server设置HTTP_PORT=19590、WS_PORT=19591、DB_FILE=data/runtime-verification/logout-presence/game01.db、BROWSER_ORIGIN=http://127.0.0.1:19590、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/logout-presence/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108。prepareAcceptanceClient.mjs先--offline准备、启动后无该参数核路由，浏览器另核真实19591。未改GM时钟，没有派发假在线/离线包。

- node tools/logoutPresenceBrowserAcceptance.cjs --resume最终正常四项通过，logout-presence-browser-1793141560389/report.json。两个原客户端真实登录、好友原send11801Msg刷新显示在线且时间准确；实际连续在线65秒后关闭第二页面/真实socket，数据库记录断线epoch而非登录epoch，原列表为“离线1分钟”（旧算法已过去65秒会算2分钟）。重复11801及11802/11808/11810/11811不改离线目标SQL或关系图；真实重连/再次关闭记录最新断线。
- 最初正常report1793141450642误把以“离线”开头的测试昵称当状态标签，状态本身正确；工具改为精确匹配原getFriendLeaveTime输出，保留失败证据并同库--resume重跑，未放松业务断言。
- 实际停止服务同库重启后，--cold两项通过，logout-presence-browser-1793141725928/report.json。离线epoch精确恢复1793141635，随真实时间流逝原标签显示“离线2分钟”，三次原控制器查询仍只读。
- 正常03-real-disconnect-offline-time.png与冷04-cold-actual-offline-time.png均实际查看；冷图头像尚在加载，仅作为准确离线文案证据，下一批工具需等可视资源就绪。最终正常/冷页面、派发与资源错误0。此批仍需原列表查询刷新，不宣称已主动广播好友上下线。
- 正常PID14304/冷PID19736均核命令、创建时刻、双端口和专库日志后停止，19590/19591空闲；正式9000/9001、正式DB和时钟未动。原始数据库、报告、截图与测试账号只留本机runtime-verification。

下一批补真实好友上下线对已打开列表的自动刷新，保护顶号时瞬时离线、非好友/外区/黑名单隔离及发送失败不阻断会话清理。
