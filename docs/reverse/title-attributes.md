# 称号属性在英雄面板、战力和战斗中的一致性

2026-10-28，负责人Codex，分支`codex/title-attributes-20261028`，起点`d5fa35a`。

任务范围：核实designation_data原始attr与显示文案，修正原titleAttrBonus返回111/112但战斗只取13/11的空加成；将拥有且有效的属性接入面板/角色总战力/真实战斗，共用当前Player时钟，不改变原称号来源、期限或穿戴资格。原函数一直按所有有效拥有累计；保留此规则，穿戴只影响外观。预计涉及title、hero、role、battle和榜单结算后同步、相应测试和原生验收。

配置实证：3000001/2的111=200、112=2000且attr_txt明确攻击+200/生命+2000，3000008的113/114各100且文案防御+100；对应原AttrNameConst的13攻击/11生命/29物防/30法防。3000003的79=200保留原2%闪避，其他18/77/78/82/86/87/98保留原编号和万分比。原客户端main.beautified.js:83313/83329给出实际属性编号及百分比显示，13109给出战力仅攻/血/双防权重；98已由现有战斗怒气技能伤害通道处理，不另造倍率。全队固定属性加入现有extraFlat路径，按既有星级/阵法百分比统一放大，避免战斗末尾额外相加产生第二套公式。

验收要求：专项起点失败/修后通过；全量回归；原生真实英雄详情/战力、真实战斗快照、未穿戴也按有效拥有累计、自然到期刷新和同库实际冷重启；截图实际查看，失败工具证据保留。使用独立29700/29701及runtime-verification/title-attributes专库/客户端/日志，正式环境不改。

首7属性专项起点全部失败（baseline.log；最初根目录误跑找不到data/config的输出已由正确server工作目录重跑替代），修后7/0；另补在线到期/失败重试/旧会话/心跳4项，11/0。最终相关71/0，完整2514/0/0跳过87.05秒（full01.log）。星6第二位英雄自身另有攻击百分比，专项预期已按该原天赋纠正，不改原配置。

原生game01已实看正确攻击2044/生命14960/双防548及FC7576，40级单将真实第1层遭两敌战斗失败，不能把失败当胜利；报告title-attributes-browser-1793170574992保留。后续game02仅将隔离夹具本人的英雄调整为200级1星，仍单将/原战斗胜负，基准由无称号原HeroAttrs得HP100340/攻击15051/双防5017、FC60204，加五个显式既有拥有夹具后应为HP106340/攻击15751/双防5117、FC62404，到期仅失HP2000/FC300。未改战斗倍率/敌人或时钟。

## 实现与回归

`services/titleAttributes.ts`只读实际已有模块，无缺省title/脏标记/落盘；兼容旧peek型调用，冷读使用Player.read。只遍历真实配置，未拥有/到期/未知条目不加，永久优先；全体拥有有效属性累计，当前外观穿戴不重复加属性。heroToProto、computeFightCapacity和ourUnits共用titleAttrFlat；战斗原末尾title三围相加移除，避免重复或漏特殊属性。VIP原独立路径保持，另有面板一致性待核。

`titleAttributeSync.ts`按真实session缓存有效属性签名；初次无变化仅记基线，原榜单事务成功后强制推原12211/20000/12011并刷新好友，即使未穿戴也同步。10秒心跳检测自然到期，全部推送用preview，不保存派生默认或提交待保存；同签名不重复推。闭合/旧session不能同步，健康好友先于本人socket尝试。失败不确认签名，下次心跳重试；特别是续期只改期限、总属性不变时，也必须留下待重试标记。该故障新增专项先失败后修，force-retry-baseline.log为证。原榜单当前外观推送移到属性重试登记之后，防止12201失败漏登记。

最终新增属性7项+同步5项，共12项通过；相关72项通过（related-final.log），最终完整2515项通过、0失败/跳过，135.94秒（full02.log）。之前full01为未补强制续期重试时的2514项，不当最终结果。原7属性起点全部失败，新增同步故障另有单独失败复现。

```powershell
# 以下在server目录，根目录运行需自行切换
node --test tests/titleAttributes.test.ts tests/titleAttributeSync.test.ts tests/rankTitle.test.ts tests/titleWear.test.ts tests/lookExpiry.test.ts tests/soulBookAttributes.test.ts tests/realmDamageAttributes.test.ts tests/pvpDamageAttributes.test.ts
node --test tests/*.test.ts
$env:HTTP_PORT='29700'; $env:WS_PORT='29701'
$env:DB_FILE='data/runtime-verification/title-attributes/game02.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29700'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/title-attributes/client01'
$env:LOG_DIR='data/runtime-verification/title-attributes/logs'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/title-attributes'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端启动node src/main.ts；验收终端保持同环境
node tools/prepareAcceptanceClient.mjs
node tools/titleAttributesBrowserAcceptance.cjs
# 确认端口/PID/启动时间/专库归属后实际停服，同库重启，再运行
node tools/titleAttributesBrowserAcceptance.cjs --cold
```

game02正常三项通过，报告title-attributes-browser-1793170709032。原属性窗口HP106340/攻击15751/双防5117/FC62404、真实第1层胜利+5进阶丹、自然180秒后HP104340/FC62104/闪避2%、好友原列表62104截图均已实看。原11001/14002战报确含相同初始HP；新获斩将王自动20000带79=200。未穿戴活动称号在真实epoch到期后，上阵及备用模型各失HP2000/FC300，原20000/12011/11801自动送达，观察者/称号/武将查询均0，全部观察号模块SQL及关系图不变；到期原所有权/期限仍保留，不续长，不用删除称号模拟到期。显式已有称号仅为隔离存档夹具（含永久优先兼容），不声称本批完成活动来源发放。

正常验收使用健康同步路径；随后针对发送失败重试补强的两行调整由失败专项及完整full02覆盖，实际同库冷重启加载最终源码继续验证。进程4556（14:56:04，game01）和27636（14:58:18，game02）均核命令/双端口/专库后退役，正式9000/9001和正式库不改。

最终同库实际冷重启一项通过，报告title-attributes-browser-1793170935927，HP104340/攻击15751/双防5117/闪避2%/FC62104原窗口截图实看正确；原到期拥有及绝对截止保留。错误/资源失败/原分发异常均0，冷进程归属核对后也已停用。下一批优先核VIP官职属性：当前progress.vipAchAttr只在battle额外相加，英雄面板/总战力缺同源入口；先核vip_data#1实际编号、等级来源与原官职界面，不把充值VIP和官职等级混为假定。

发布版本：业务50b4c8c，合入ed73ffb；合并后8文件相关72项通过、0失败/跳过（merged.log）。冷进程4472（15:02:05）核命令/双端口/日志专库后已停，29700/29701无遗留监听。
