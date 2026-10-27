# 好友点领取余额边界

2026-10-28，负责人Codex，分支codex/friend-points-boundary-20261028，起点d898385。

业务07d44f0，合入6b051c1，合并好友/私聊/资料/榜相关89/0。

真实11813把整批ids的10点奖励直接addRes，未校验R12011.energy的uint32上限。范围：领取前校验原始余额与整批增量，非法/溢出不消耗inbox/accepted、不提交无关待存档、不成功推送；精确上限允许。保留原每日50、每次10本地策略、赠送拒重、上海日界、事务失败回滚和原生按钮。不修改全局钱包或其他资源。新增专项，隔离19560/19561与runtime-verification/friend-points/game01.db/client01完成真实鼠标及实际重启冷恢复。

## 实现与回归

- 11813在验证关系/名单/每日次数后，读取原始wallet.energy，拒绝负数、小数、非有限数、错误类型及整批超过4294967295的奖励；不通过addRes的截断/强转掩盖损坏余额。缺失资源键仍从0开始。
- 校验拒绝在既有Player.commitMutation内抛专用失败，恢复图、钱包、脏模块、待通知和SQL；外层只回11813失败及原计数。原事务成功/存档失败处理不变。
- 用真实error_code_data的1001041“超出上限”，避免原code0只显示“未知错误”；没有新造客户端文案或改协议格式。
- tests/friend.test.ts新增4项起点全部失败，修后4/0：单笔拒绝保留既有领取计数与无关待保存、整批溢出不部分消耗、精确上限落盘/拒重/真实扣费后重试、七类损坏原值不截断。相关friend/friendProfile/privateChat共45/0，已有SQL写后异常和每日50/上海跨日/赠送拒重仍通过。
- 完整node --test tests/*.test.ts最终2379/0/0跳过69.07秒，证据data/runtime-verification/friend-points-full02.log；第一版2379/0后补原错误码，最终版重新全套。静态585处理器/0重复、184候选、409未注册，交付213/0。

## 原生证据与运行

在server目录设HTTP_PORT=19560、WS_PORT=19561、BROWSER_ORIGIN=http://127.0.0.1:19560、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/friend-points/client01、ACCEPTANCE_OUTPUT=data/runtime-verification/friend-points、LOG_DIR为该任务logs、WORLD_LEVEL=108。先prepareAcceptanceClient.mjs --offline，启动后不带--offline核HTTP路由，浏览器另核WebSocket端口。

- 早期game01.db正常三项通过，实际截图发现余额拒绝文案“未知错误”；修成原1001041后使用新独立game02.db重建夹具，不覆盖game01证据。最终DB_FILE=data/runtime-verification/friend-points/game02.db。
- node tools/friendPointsBrowserAcceptance.cjs最终正常三项通过，friend-points-browser-1793139032562/report.json：真实鼠标一键10点到4294967295，原12011/界面/SQLite一致；强制重复领取拒绝；第二原生客户端真实鼠标赠送产生11814和待领取状态2；满额再点拒绝，原提示“超出上限”，保持领取计数1、待领礼物和SQL，未发成功资源更新。截图实际查看。
- 实际停服同库重启后--cold最终两项通过，friend-points-browser-1793139245672/report.json：精确余额、已领朋友和另一待领礼物恢复；真实鼠标仍拒绝、原文案显示、图与钱包不变。正常/冷页面、派发、资源错误均0，冷截图实看。
- 冷首轮只等收包400ms，客户端启动队列尚未派发就取提示而误判；改为等待真实showTips被调用，再核原文案，不伪造触发或放松断言。该轮报告1793139164933保留，最终复验通过。
- 工具按数据库名保存fixture-game02.json，支持--cold；--resume只适用于尚未完成的初始夹具，已满额正常夹具应改用--cold。所有账号、数据库与原始报告只留隔离本机目录，正式环境/存档和时钟未动。
- 自有PID9104、23424和20576分别按命令/创建时间/19560与19561双端口/专库日志核实后停止，端口已释放。
