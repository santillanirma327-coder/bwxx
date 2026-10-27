# 好友改名资料即时刷新

2026-10-28，负责人Codex，分支codex/friend-rename-refresh-20261028，起点05c3ebb。

业务547af0a，合入ebf5585；合并后好友/命名/资料/核心/离线时间/全部排行榜197项通过、0失败，friend-rename-merged01.log。

现有好友主动推送仅触发上下线，在线好友12071/12072成功改名后已打开列表仍显示旧名。范围：仅在真实改名事务提交后通知本区双向未屏蔽好友，以原11801和既有只读投影刷新；失败/同名无变化不通知，不产生虚假上下线、不保存接收方或关系图。

## 实现与回归

- GameModule新增可选onRoleProfileChanged，World在未stop时逐模块调用并隔离异常；角色两入口成功完成事务、回复及12011后通知，失败和同名直接返回路径不触发。
- Friend复用上下线已经验证的只读完整列表投影，以同区双向真好友/双向黑名单/当前接收会话检查过滤，逐接收异常隔离；不新增协议、客户端轮询或假上下线。
- tests/friendRename.test.ts新增6项起点0通过/6失败→6/0，含两入口名字/女性0/精确落盘/只读接收方、写后失败重试与同名/非法不通知、三种关系边界、外区/陌生/闭合、发送与模块钩子失败、跨日不写及stop抑制。roleRename原测试只补世界方法桩。
- focused两文件20/0，friend-rename-focused01.log；相关六文件65/0，friend-rename-related01.log；完整node --test tests/*.test.ts为2421通过/0失败/0跳过，65.07秒，friend-rename-full01.log。静态585处理器/0重复、184候选/409未注册，friend-rename-audit01.log。

## 双原生与实际重启

server目录HTTP_PORT=19620、WS_PORT=19621、DB_FILE=data/runtime-verification/friend-rename/game02.db、BROWSER_ORIGIN=http://127.0.0.1:19620、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/friend-rename/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108；prepareAcceptanceClient.mjs先offline再真实HTTP验证，浏览器另核19621。

- node tools/friendRenameBrowserAcceptance.cjs最终正常三项，friend-rename-browser-1793143955126/report.json：原个人改名实际鼠标新5126、450→250/count3，观察者原列表无需11801请求，恰一原包自动新名/在线；原引导女性勾选和鼠标女5126、count4/50、女性0，观察者仍在线且新名/性别立即更新；原同名与余额不足确认无多余通知、扣费或SQL变化。观察者全部模块SQL与关系图不变。
- 首次运行前路径反斜杠转义语法错误已纠正；game01首轮1793143871565个人改名已通过，但原引导异步默认随机名字覆盖工具提前写入，实际wire是新都郡雅香，工具等预期名失败。工具改为等视图/女性勾选完成后再设置并断言输入，保留失败报告，全新game02重跑成功；未更改原UI或放宽姓名断言。
- 实际停服同库重启，--cold两项通过，friend-rename-browser-1793144015712/report.json：女5126/女性0/count4/50与原好友列表精确恢复，再次原鼠标不足拒绝，无观察者查询/好友通知/模块SQL或关系图变化。
- 正常02个人新名、03女性新名与冷05恢复头像/文字截图均实际查看，原列表完整显示新名、真实头像与在线状态。最终正常/冷页面、派发、资源错误0。引导仍是直接打开原视图后真实鼠标提交，不宣称恢复自动引导。
- 自有game01 PID11400、game02正常PID22364、冷PID23792均核命令/创建时刻/双端口/专库日志后停止；19620/19621空闲。正式9000/9001、正式账号/数据库、GM时钟及他人工作区未动。原始证据仅留本机。
