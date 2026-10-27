# 招募信息首次初始化与纯查询隔离

2026-10-28，负责人Codex，分支codex/recruit-info-isolation-20261028，起点c7488c8。

业务4ba2399，合入a2e3dd5，合并后招募/好友/日常及其他招募相关87/0。首次合并检查误在仓库根目录运行、缺data/config导致失败，未改业务；纠正为server目录后87项全部通过，recruit-info-merged01.log。

发布交付检查node tools/verify_handoff.js：222项/0失败，recruit-info-handoff02.log。

30401在事务前getRes创建实际默认wallet，写后失败仍残留；门槛已为1000时infoPayload又在真实对象上getSave创建recruit。范围：保持首次1000积分兑换门槛的原合法持久事务，原始门槛缺失/损坏时直接规范到固定1000而非NaN差量，预检/信息只用隔离投影，失败不留默认模块、纯查询不提交待保存。费用/卡池/保底/05:00免费不变。独立19580/19581及runtime-verification/recruit-info/game01.db/client01验证原生信息刷新、免费可见与实际同库冷恢复。

## 修改与回归

- 30401先在previewPlayer读取原始门槛，只有不严格等于数值1000时，才在原commitMutation事务直接写固定1000并标记wallet。首次真实成功仍先12011再30401；失败不发成功或资源更新。
- infoPayload始终读取隔离投影，已初始化角色的三次查询不创建recruit，不提交无关待保存，不发额外12011。首次缺省信息仍呈现两种免费、零倒计时与30次首保底。
- recruitEconomy新增3项在起点全部失败，修后通过：已初始化纯查询、全新角色写后失败与重试、NaN/Infinity/错误字符串/null/负数/小数/字符串1000规范化而不动700积分。相关招募/好友/日常40/0。
- 完整node --test tests/*.test.ts：2388通过/0失败/0跳过，68.43秒；日志data/runtime-verification/recruit-info-full01.log。基线recruit-info-baseline01.log，相关recruit-info-related01.log。静态仍585处理器/0重复、184候选/409未注册；本批未增协议。

## 原生与实际重启验收

在server目录设置HTTP_PORT=19580、WS_PORT=19581、DB_FILE=data/runtime-verification/recruit-info/game01.db、BROWSER_ORIGIN=http://127.0.0.1:19580、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/recruit-info/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108。使用prepareAcceptanceClient.mjs --offline生成隔离覆盖；服务启动后核HTTP及WebSocket路由。夹具只有实际武将/阵容和500友情点/700积分，开始没有积分门槛或recruit模块。

- node tools/recruitInfoBrowserAcceptance.cjs正常两项通过，recruit-info-browser-1793140701614/report.json。首次原客户端进场持久初始化1000，原700积分/500友情不花费、recruit仍未落盘；打开原RecruitCtrl.showRecruitView并三次真实reqRecruitInfo，原UI显示700/1000、500友情与两处免费，钱包/recruit SQL不变，无抽卡/额外资源包。
- 实际停止服务、同库重新启动后，--cold两项通过，recruit-info-browser-1793140895254/report.json；门槛与余额冷恢复，三次原控制器刷新仍只读。此批明确为原控制器信息刷新验收，不称鼠标抽卡。
- 正常01-native-readonly-info.png和冷02-cold-readonly-info.png均实际查看，原生酒馆完整可见；正常/冷页面、网络资源和原派发错误均0。
- 自有正常PID26128、冷PID5948分别核命令、创建时刻、19580/19581双端口和专库日志后停止，双端口空闲。正式9000/9001、正式存档及GM时钟未动。账号、数据库、原始报告与截图仅留本机runtime-verification目录。

后续按真实生命周期审查好友离线时间：last_logout_at目前无实际写入，不能把本批信息查询通过当在线/离线行为已完成。
