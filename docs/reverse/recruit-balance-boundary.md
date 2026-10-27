# 酒馆招募协议余额与失败隔离

2026-10-28，负责人Codex，分支codex/friend-recruit-audit-20261028，起点513c806。

业务51dd1e3，合入edd3744，合并后招募/好友/日常及其他招募相关84/0。

友情招募30402会扣100/1000友情点并增加2/20积分；三类招募的积分与名将经验均未检查原12011的uint32上限，且校验/失败tail会在实际玩家上初始化默认hero/recruit/wallet。范围：只读隔离预检、原始余额及本次增减量协议上限、实际事务内创建/修改默认存档；保留原卡池、概率、首次/保底、05:00免费、票据优先级、费用/积分经验及原生动画。独立19570/19571与runtime-verification/friend-recruit/game01.db/client01验友情单抽/十连、拒绝与实际重启冷恢复。

## 改动与回归

- 30402从previewPlayer隔离预检与失败尾部描述，真正的recruit/hero/wallet默认模块仅在原事务执行时创建。首次写后失败还原为模块不存在，无关待保存保留。
- 汇总整批本次扣费/增加后校验原始余额与uint32结果：战将/友情/名将各自1/2/20积分，名将每次5000武将经验，实际钱包扣费资源也不得用小数、非有限数或超协议值。精确4294967295允许，不把1000兑换门槛当积分存量上限。
- tests/recruitEconomy.test.ts新增6项起点全部失败→6/0，含三池单抽/十连积分溢出、精确积分/经验上限、名将经验整批拒绝、友情/积分七类原值损坏、全新角色拒绝无默认模块、首次免费招募写后失败/重试。原10项费用、背包容量、积分门槛、05:00免费、概率/保底和原事务仍通过；含好友/日常共37/0。
- 最终完整node --test tests/*.test.ts：2385通过/0失败/0跳过70.99秒，data/runtime-verification/friend-recruit-full01.log。静态585处理器/0重复、184候选/409未注册，交付216/0。本批不修改30401信息初始化的既有策略。

## 原生验收

在server目录设置HTTP_PORT=19570、WS_PORT=19571、DB_FILE=data/runtime-verification/friend-recruit/game01.db、BROWSER_ORIGIN=http://127.0.0.1:19570、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/friend-recruit/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108。先prepareAcceptanceClient.mjs --offline，启动后不带--offline核HTTP路由，浏览器另核WebSocket端口。工具按DB名保存fixture-game01.json，不使用GM时钟或固定抽卡随机数。

- node tools/friendRecruitBrowserAcceptance.cjs正常三项通过，friend-recruit-browser-1793140023925/report.json：真实鼠标友情单抽/十连、自然原动画及1/10张翻牌和确认，原1100友情点消耗100/1000至0、积分2/20至22、十二个真实武将持久化；另一角色2分精确加到4294967295并扣100，下次再点拒绝、原提示可见、钱包/武将/日常/保底SQL不变。
- 单抽/十连两次12011更新先于30402成功，已据保存的原网络报告再次断言；工具补同样顺序断言以便复用。正常十张结果与溢出提示图实际查看，不通过跳过动画/派发假点击完成。
- 实际停服同库重启，node tools/friendRecruitBrowserAcceptance.cjs --cold两项通过，friend-recruit-browser-1793140162612/report.json：十二个真实武将、0友情/22积分恢复；满额另一角色还剩100友情、两将，下次真实鼠标仍拒绝且不扣费/不发成功更新。冷提示截图已实看，正常/冷页面、派发、资源错误0。
- 自有PID26056和冷PID22132分别核命令/创建时刻/双端口/专库日志后停止；正式9000/9001、正式存档和时钟未动。原始账号/报告/DB只留本机隔离目录。
