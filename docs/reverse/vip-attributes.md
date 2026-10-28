# VIP权威等级、全体属性和升级原子结算

2026-10-28，负责人Codex，分支codex/vip-attributes-20261028，起点65bd748。

原progress.vipAchAttr使用已加载recharge，另算max(累计充值对应等级,旧vip_ach_lev)，与原12011/12401/头像徽章读row.vip_lev不同；冷读尚未加载recharge时可能无加成。battle只在heroAttrs结束后另加攻血物防，未接86/87，英雄面板和角色总战力也没入口。任务12403的已领标记/奖励尚未保存即返回成功、最后任务升级主表却未与模块同事务；12405同样有主表/镜像部分写风险。原属性7项/升级6项起点均全失败，原始输出在server/data/runtime-verification/vip-attributes/。

原证据：vip_data#1为0～13档绝对累计attr，1档HP900/攻击90，13档HP45000/攻击4500和86/87各1000（PVP增伤/免伤各10%）。原客户端83313明确实际属性ID，35681的12401按当前vip_lv取任务，74798面板大字为下一档预览；唯一下发口vipLevel始终是主表权威值，充值/任务两条既有升级路径保留。本批不重定充值门槛或官职规则；属性不再从旧镜像推导另一等级。

实现：vipAttributes只读同一row并夹0～13，用当前档属性一次；hero/role/battle共用extraFlat和原星级/阵法百分比，移除battle末尾VIP三围另加。setVipLevel/forceVipLevel仅提交后标记VIP属性刷新；真实session用原20000/12011/12201与好友资料更新，preview无派生保存，签名去重/失败心跳重试、旧会话跳过。

升级预检用preview，12403只允许原当前档真实任务、校验进度/已领/原20～100元宝奖励整批uint32边界；成功同事务保存奖励、标记、可选主表等级及镜像后才成功，写后异常无成功或资料通知且可重试。12405原全部已领取条件/只升一级保留，拒绝小数请求，不因拒绝创建真实默认或提交pending。原最后任务自动升级的玩法保持，不强迫再激活一次。

验收：专项、相关/全量；独立29710/29711专库/客户端，原VIP任务领取或激活按钮、真实属性/战力/徽章/好友自动刷新、真实战斗和实际同库冷重启，截图需实看。正式环境与GM时钟不改。

原生首轮game01报告vip-attributes-browser-1793171961674，原最后任务鼠标升级和VIP13真实攻血/PVP面板均通过，但旧档全部已领时激活按钮超时。实看failure-1：四项都“已完成”，当前进度仍0/4。原VipCtrl.updateScmd12401（35681）只有getTaskDataByTaskId返回缺失才a++，getTaskCompleteStatus也按缺失判断，12403成功处理本就splice删除已领行；服务端显式status2会导致计数永远0。现在12401仅回本档未领取的0/1项，原端自动画已完成并计算正确3/4、4/4和激活按钮，没有修改客户端JS或伪造资格。双端真实处理器VM分别验证部分/全部已领，共4项起点均失败（baseline-native-progress.log），修后通过。原game01不记整轮通过，13584（15:19:11）已核命令/双端口/专库停用，新game02重新完整验收。

已补同步4项：提交后武将/FC/徽章/好友刷新、事务失败无异步假推/重试、socket失败健康好友先收且本人重试、世界心跳和旧会话保护。最终新增21项（属性7/升级6/同步4/双端模型4），相关81项通过；首完整2532通过为补原清单语义之前，不记最终。初专项夹具把SQLite行的原型与structuredClone直接比、缺recharge夹具使用undefined写入的问题已改为同源结构快照和真实无模块初始化，起点原业务失败断言在其之前已出现，未把夹具问题当业务修复。

最终完整2536项通过、0失败/跳过，116.62秒（full02.log）；相关81项通过（related-final.log）。该版本包含原任务清单省略语义和升级保护，不以首全量代替最终。原生game02正常三项通过，报告vip-attributes-browser-1793172193968：真实最后任务鼠标→20元宝只发一次/VIP1，原激活鼠标→VIP1但不付元宝，双方原20000/12011/徽章和好友零查询自动更新61429，全部观察号模块SQL/关系图不变。原属性窗口HP105240/攻击15541/双防5017/FC61429，VIP13原HP149340/攻击19951/PVP10%/10%和原首层自然胜利+5进阶丹截图均实看正确，14002起始HP105240与面板同源。原任务界面大字“下一级VIP2”是预览，当前徽章/权威仍VIP1；不得据预览给VIP2属性。

复现环境全部在server目录：
```powershell
node --test tests/vipAttributes.test.ts tests/vipUpgradeEconomy.test.ts tests/vipAttributeSync.test.ts tests/activityCommonEconomy.test.ts tests/titleAttributes.test.ts tests/titleAttributeSync.test.ts tests/pvpDamageAttributes.test.ts tests/playerInspection.test.ts tests/friendRename.test.ts
node --test tests/*.test.ts
$env:HTTP_PORT='29710'; $env:WS_PORT='29711'
$env:DB_FILE='data/runtime-verification/vip-attributes/game02.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29710'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/vip-attributes/client01'
$env:LOG_DIR='data/runtime-verification/vip-attributes/logs'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/vip-attributes'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端保持同环境
node tools/prepareAcceptanceClient.mjs
node tools/vipAttributesBrowserAcceptance.cjs
# 核对进程/端口/专库归属，实际停服同库重启后
node tools/vipAttributesBrowserAcceptance.cjs --cold
```
正常10868（15:23:02）核命令/双端口/专库后停服，再以最终源码实际同库重启验收。正式环境和时钟未动。

实看还发现下一独立界面问题：最后任务自动升级后，上方“下一级VIP2”及部分属性文字已变，但原宣传图片/官职徽章可能仍VIP1/屯长；显式激活路径因first_request置true而能正确显示VIP2/令史。后续应核原scmd12401Handler的first_request条件、同级重拉与手动翻页意图，补双端VM和原生图；本批未声称自动升级的下一档所有宣传图均已刷新。

最终实际同库冷重启一项通过，报告vip-attributes-browser-1793172355879，VIP1/13原属性窗口截图实看正确。领奖号120元宝、激活号100，双方权威/镜像1，HP105240/FC61429及VIP13PVP10%各保持；无重复奖励、错误/缺资源/分发异常均0。冷进程核对命令/双端口/专库后亦退役。

发布版本：业务85882fe，合入b2d451b；合并后9文件相关81项通过、0失败/跳过（merged.log，3.77秒）。冷进程13444（15:25:45）核命令/双端口/日志专库后已停，29710/29711无遗留监听。
