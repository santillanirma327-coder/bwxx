# VIP面板12401只读隔离

2026-10-28，负责人Codex，分支codex/vip-info-isolation-20261028，起点f6e6f31。

任务：原onVipInfo直接getRechargeSave/syncAchLev，未触达玩法也会创建recharge/hero/hangup等默认，补旧字段或改镜像；vipTaskValue的冷dungeon.peek还可能遗漏真实普通进度。先新增原始复现，再仅对12401读取做隔离投影。保留当前row权威、原任务计数/进度、已领清单省略、升级/领奖事务和合法状态写入。不为读取提交任何pending，不移除真正mutation中的镜像同步。

预计修改recharge.ts和专项/原生工具。验收：无模块/旧稀疏档/未保存真进度/写入不可用/冷进度/满级/全领/真实后续领奖激活；相关/全量，独立29730/29731专库/客户端原VIP界面反复重拉、旧镜像保持和真正领取升级/实际冷重启，截图实看。正式环境与GM时钟不改。

原9项起点2通过/7失败（baseline.log）：无模块初始化、旧稀疏档补字段/镜像改写、未保存真进度隔离、冷普通10层读取、全领/满级不写以及后续合法操作。新实现仅在onVipInfo创建previewPlayer，所有getRechargeSave兼容补齐及vipTaskValue派生读取留在副本，不再在查询中syncAchLev。原mutation中的syncAchLev不改；读取当前dirty模块仍用其真实内存值，副本peek会从原read读冷SQL进度，避免原dungeon.peek未加载而报0。没有新增SQL事务、保存或通知。

专项9/0、相关50/0，完整2565项通过、0失败/跳过，103.02秒（full01.log）。未改客户JS/协议/配置/游戏时钟，原已领省略及当前档计数和任务升级事务相关仍通过。原生工具移用时有一处stored重复声明，node --check已查出并修正后单独确认语法通过再启动；失败语法阶段未运行夹具或领奖，不记原生通过。

原生game01正常三项通过，报告vip-info-browser-1793176080650：旧档rowVIP1/mirror0和普通10层夹具实际原端登录/原VIP窗口，自动与三次主动12401均保留旧镜像0及全部角色/模块SQL、无12011/12201/20000伴随资料包；清单只余原41任务10/10，原画面3/4可领。随后真实41领奖鼠标仍原子发30元宝，主表/镜像升级2、已领标记保存，原英雄/好友FC61654自动推送，观察号零查询且全部SQL/关系图不变。之后VIP2三次重拉再次纯读；VIP13/mirror0原满级空任务多次查询也不迁移。三张原界面截图均实看正确，错误/缺资源/分发异常均0。

正常27960（16:26:45）核命令/双端口/日志专库后停服，独立29730/29731、DB/runtime输出/client01均在本任务目录，再实际同库重启。全部已领完在线礼的中性夹具避免合法计时影响SQL全量断言，未忽略任何模块或角色列；普通已通关历史及当前档已领为显式合法存档夹具，不声称本批通过新战斗获得10层。

复现（在server目录）：
```powershell
node --test tests/vipInfoIsolation.test.ts tests/vipUpgradeEconomy.test.ts tests/vipAttributes.test.ts tests/vipAttributeSync.test.ts tests/vipPreviewClient.test.ts
node --test tests/*.test.ts
$env:HTTP_PORT='29730'; $env:WS_PORT='29731'
$env:DB_FILE='data/runtime-verification/vip-info-isolation/game01.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29730'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/vip-info-isolation/client01'
$env:LOG_DIR='data/runtime-verification/vip-info-isolation/logs'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/vip-info-isolation'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端保持同环境
node tools/prepareAcceptanceClient.mjs
node tools/vipInfoBrowserAcceptance.cjs
# 核端口/PID/时间/专库，实际停服同库重启后
node tools/vipInfoBrowserAcceptance.cjs --cold
```
正式9000/9001与正式库、GM时钟均未动。下一批回到已有实看证据：VIP“新”贴纸偶尔盖住冷预览的百分比末尾，先测原timeFunc中的文本测量与动画布局时序，保留原文/颜色/翻页与已完成查询隔离，不凭截图元数据推断排版正确。

实际同库冷重启两项通过，报告vip-info-browser-1793176987501，VIP2/镜像2/130元宝以及VIP13旧镜像0均保持；三次真实查询全部主表/模块SQL不变、无额外资料包。第04冷原界面截图实看正确，错误/缺资源/分发异常均0。冷进程归属核对后也已退役。

发布版本：业务0754fa3，合入c898f57；合并后5文件相关50项通过、0失败/跳过（merged.log，3.19秒）。冷25700（16:42:57）核命令/双端口/日志专库后已停，29730/29731无遗留监听。
