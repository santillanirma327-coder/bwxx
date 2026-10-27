# 好友原列表上下线主动刷新

2026-10-28，负责人Codex，分支codex/friend-presence-push-20261028，起点4bb8989。

业务490f171，合入5e886ca；合并后会话/好友/在线礼物/全部排行榜170项通过、0失败，friend-presence-merged01.log。

实际双客户端中好友登录/断线后已打开列表仍保留旧状态，需手动11801才改变。范围：用原11801完整列表推送真实上下线变化；合并同轮变更防顶号闪离线，只有本区双向真好友且双方未屏蔽才能触发，发送失败隔离。不借通知持久化关系图/跨日或角色模块，不增加协议/客户端轮询/假状态；保留真实离线时刻与重试。独立19600/19601及runtime-verification/friend-presence/game01.db/client01验双原生零手动查询自动刷新和实际重启。

## 实现与回归

- GameModule新增可选onPresenceChanged钩子；World仅真实在线拥有会话变更排队，同轮setTimeout(0)按rid合并、再读取最终状态。重复addOnline/陈旧cleanup不推，stop取消队列并抑制关闭过程推送。逐模块异常隔离。
- FriendModule只触发本区双向真好友且互不屏蔽、当前有效且未关闭的接收会话，以原list/profile/11801生成完整列表。load仅投影上海日界，不保存关系图或清脏；逐接收方异常隔离，某socket发送失败不影响其他好友或退出。
- tests/friendPresence.test.ts新增6项起点全部失败→6/0：上下线主动原包/待保存不落盘、顶号合并/旧清理、双向同区/双方黑名单/陌生人、发送异常、跨日与无图只读、关闭接收方与stop取消队列。相关会话/好友/在线礼物/排行78/0，friend-presence-related01.log。
- 完整node --test tests/*.test.ts：2401通过/0失败/0跳过，64.65秒，friend-presence-full01.log；静态585处理器/0重复、184候选/409未注册。

## 原生与实际重启

server目录环境HTTP_PORT=19600、WS_PORT=19601、DB_FILE=data/runtime-verification/friend-presence/game01.db、BROWSER_ORIGIN=http://127.0.0.1:19600、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/friend-presence/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108；prepareAcceptanceClient.mjs先--offline再实际HTTP路由核验，浏览器另核19601。

- node tools/friendPresenceBrowserAcceptance.cjs --resume最终正常三项，friend-presence-browser-1793142315199/report.json：打开原好友列表后不发送观察者11801，真实第二客户端登录自动变在线、同账号第三客户端顶号收到原12021且观察者恰一包在线、旧连接关闭无离线闪烁、实际拥有socket关闭自动离线；观察者全部模块SQL与关系图不变。
- 首轮report1793142240958遇原客户端尚未完成settings/quickActivity进场写入，快照比较失败。工具加原Rank就绪及进场请求尾部等待后再取完整模块基线；未移除模块、不放宽SQL断言。同库--resume重跑成功，原失败保留。
- 实际停止服务同库重启，--cold三项通过，friend-presence-browser-1793142427276/report.json：精确离线epoch冷恢复、双原生自动上线/断线、零观察者查询/模块SQL和关系图不变。
- 工具严格等原头像iconImg.texture和visible后截图；正常02在线/04离线及冷05离线图均实际查看，真实头像/8676战力/在线与离线文案完整；最终正常/冷页面、派发和资源错误0。未模拟网络包或客户端事件派发。
- 自有正常PID25616、冷PID21908核命令/创建时刻/双端口/专库后停止，19600/19601空闲。正式9000/9001、正式数据库与GM时钟未动，账号/原始报告/截图仅留本机。
