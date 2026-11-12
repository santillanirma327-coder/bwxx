# 本服逐鹿接续交接（2026-11-12 23:37）

用户要求整理后换对话继续。下一对话先读本文件，再读 `codex-plan-20261111.md` 和 `warlords-20261112.md`；不要重做已完成十三批底层审查，也不要把本次交接视为本服逐鹿已交付。

## 仓库与目标

- 工作区 `D:\AI_project\bwxx-unified`，PowerShell，Node `D:\AI_tools\tools\node\node.exe`（24.22.1）。
- 当前分支 `codex/warlords-20261112`。已发布检查点 `b55fd7a20065e6db2f381a71bb18e8fd03789176`，交接时另保存其后的排行和原生工具WIP，见分支最新提交。
- 远端 `https://gitee.com/zhang99034/bwxx.git`。main仍为录像馆发布 `341c711510a56234158bc488fcfa42f8cc19bf06`；本服逐鹿尚未合并main。
- Codex持续目标仍active：以文档最终目标为准，优先补齐8827已有内容，服务端权威、真实经济/持久化、原客户端可玩。用户已授权常规问题自主决定，不反复询问，不新建续跑自动化。
- 当前开发步骤8仍未勾选。七日目标、段位赛、录像馆均已发布，详见各release文档；不要重复做上一批。
- 不派生子代理，除非用户或适用仓库规范明确要求。本轮未用技能或CUA；后续若应用技能按其要求先读。

## 已完成实现

逐鹿详细证据和本地规则解释均在 `warlords-20261112.md`。已有真实资格前128冻结、7场选拔、32强四组BO3和真实季军赛、逐局11型战报、个人独立阵容、竞猜钱包、真实名次与转换邮件、限时前四称号及耐回拨撤销、真实每日膜拜、原历史/淘汰图、共享99自然回放和录像馆kind3。

`b55fd7a2` 完成默认接线：

- `modules/warlords.ts` 注册且仅注册11条原接收：14241/42/43/44/45/46/47/48/49/53/54。14240/50/51/52纯推送，跨服14271等仍不接。
- `services/warlordsWorld.ts` 由实际World.start与10秒tick调用：原排期冻结、最多48个有界真实阶段恢复、独立竞猜、名次/转换邮件和称号撤销。查询不拥有赛事进程，不写默认值。
- 最终竞猜支付与转换邮件在同一事务；真实邮件INSERT故障后全部回滚，冷重试仅支付一次。服务层没有套嵌套BEGIN。
- 登录在绑定/顶号前核验逐鹿个人来源；坏档或复制owner不踢原会话、不改SQL。
- 独立进程复现战报变为{}后丢失type/marker、落入通用回放。已增加同事务 `warlords:record:zone:id` 引用并由赛果账本核验，共享回放和录像馆先按引用分流；正文伪装切磋也不能绕过。
- 实际默认主入口启动日志已核654个处理器、91个模块；没有注册重复（原默认测试验证）。

之后已实现但在交接WIP提交中的小补充：原“排行榜”按钮走15001/type9，先复现0/1真实空榜失败，再接 `warlordsQualifierRank`。显示真实选拔积分val1、冻结战力val2和冻结姓名/外观；包括离线实际参赛者，分页和自己的名次一致，不把最终名次、竞技积分或旧候选统计混入。RankModule仍拥有15001，没有新抢协议。

## 已完成验证（不能冒充最终完整验收）

日志均在 `server/data/runtime-verification/`：

| 结果 | 日志/报告 |
| --- | --- |
| 默认原6项失败基线转6/0 | warlords-20261112-activation.log |
| 默认/奖励39/0 | warlords-20261112-world-second.log |
| 逐鹿全层534/0/0跳过 | warlords-20261112-default-broad.log |
| 扩展旧默认/登录后台/审计656/0 | warlords-20261112-default-related.log |
| 后补实际登录顶号/切换与独立引用11/0 | warlords-20261112-reference-login.log |
| 原type9排行及相关213/0 | warlords-20261112-rank-related.log |
| 24个独立Node进程通过 | warlords-20261112-recovery-third.log、warlords-recovery-oDYMmt/report.json |

独立进程工具 `server/tools/warlordsRecoveryProbe.ts` 使用实际默认注册表和真实World.start，每步独立进程。两支真实相同队伍，7选拔+3局冠军赛共10条真战报，3封真邮件、130竞猜余额、跨日2次膜拜；包含真实写后故障、最终支付/邮件原子冷重试、重复/回拨、下一期开赛称号到期和回拨不复活、损坏回放拒绝。未注入伪胜负/奖励。前两轮工具失败也保留：第一次写错14009字段id（应record_id）；第二次发现并修复上述空战报绕过。

**本次完整回归未完成。** `warlords-20261112-full-first.log` 于23:24左右启动，期间补了type9，因此也不是最终冻结树验收。用户要求交接后，于23:36核对实际测试父子进程并中断，保留日志：**已出现14075个通过标记，0个失败标记，没有最终summary**。严禁写成完整14075/0通过，更不能沿用录像馆15052/0当逐鹿完整结果。下次必须冻结源码后从server目录重跑。

## 原生验收：有部分真实通过，整体仍未通过

两个新工具都属于**尚未验收完成的工具WIP**：

- `server/tools/warlordsAcceptanceBoot.ts`：21430/21431隔离端口、数据库/日志/覆盖客户端均限定在 `data/runtime-verification/warlords-native/`。`--prepare`仅创建2个真实拥有角色和队伍；普通启动导入真实main，只在首个World.start之前设置隔离runtime timeOffset，不注入模块、处理器、赛果或收据。
- `server/tools/warlordsBrowserAcceptance.cjs`：原Egret界面、真实鼠标、真实WS/SQL；10110仅用于测试设置隔离服务器时间，10010同步客户端校时。没有改系统时间。

原生排期固定为**2026-11-17周二21:00上海**，启动先在20:30预告窗口；OPEN_TIME=1794315600，满足原72小时资格。两逻辑核心affinity3/Idle、浏览器串行。

### 第一轮：lifecycle-20261112

路径 `server/data/runtime-verification/warlords-native/lifecycle-20261112/`，报告 `warlords-browser-1794497388356/report.json`。

实际完成并实看截图：

1. 原城市活动鼠标进入预告和冠军页，原布阵按钮查14012/type13真实拥有队伍。
2. 原竞猜鼠标选人、原金额窗口确认下注1币，SQL已保存，原界面显示余额99。
3. 真实World心跳发布战报，原竞猜自动14009请求99回放，自然20回合播放结束并出现原录像结果；未强制胜负/跳播。

失败在赛后 `podium()` 等待pageGroup[0]：原ViewMgr复用旧窗口，不会只因openWarMainUi传tab0便切换旧页签，截图仍“我的竞赛”。无客户端异常。工具已改成实际点击原生第0页签，此修正随后尚未走到此处复验。

截图 `04-original-one-coin-bet-committed.png`、`05-original-natural-tournament-replay-result.png` 已用view_image实看，真实双角色、原已下注标记、真实自然录像结果。第一轮完整赛事已由实际World完成，但fixture文件末尾保存尚未执行，不能直接当冷验fixture使用。

### 第二轮：lifecycle-final-20261112（当前待修点）

路径 `server/data/runtime-verification/warlords-native/lifecycle-final-20261112/`，报告 `warlords-browser-1794497660783/report.json`。已完成城市预告/布阵查询，切换开赛后再点击城市活动入口时报 **Obscured original control entry**。

很可能是实际新赛事14240启动弹窗异步出现，`city()`先closeExceptPointView、等待activityBtnList，再等300ms点击期间弹窗覆盖。应先检查报告failure.png/debug确认，修验收器的真实UI同步/关闭已知弹窗或等待可点击，**不要绕过hitTest检查、直接派发事件或改业务假回包**。当前原生工具未完成，不能宣称暖/冷通过。

本轮真正的待执行内容：赛后真实2人领奖台/空3、4名、原膜拜按钮、原15001/type9排行按钮；真实服务停服冷启后同库原城市进入/历史/相同99自然播放；原邮件行+附件鼠标领取真实rank和coins邮件并比对精确钱包；下期到期/回拨冷启。邮件和到期分支代码已经写入工具，但**从未执行通过**。

注意实际原生角色登录可能获得已有擂台称号，冻结战力不同，所以冠军BO3可能2局结束。原生历史断言已改为与真实冠军赛games.length一致（2或3），不要硬凑3局；3局真实恢复已有独立进程证据。

工具的暖成功末尾才保存recordId/source/records和restartAt（下一原周四21点前1800秒）。失败库当前没有这些完整字段，**不能不检查fixture就跑--cold**。下一次完整暖验应创建第三个独立目录，保留上述失败库/证据，不清库后伪称同库重试。

## 进程、数据和恢复命令

交接前已停止当前隔离原生Node进程20216和完整测试父/子进程；本轮先前原生12620也已停止。两个浏览器已自行退出。工具session 82581/68909/22866等已回收，无需继续poll旧session ID。DB、WAL、截图、日志全部保留。正式9000/9001未启动/修改，正式玩家库、系统时间未触碰。

隔离环境脚本可参考（是本机忽略文件，不入Git）：

`server/data/runtime-verification/warlords-native/lifecycle-final-20261112/env.ps1`

创建下一份独立目录时，把该env脚本所有lifecycle-final-20261112替换为新目录名，保证DB_FILE、LOG_DIR、GAME_OVERRIDE_ROOT、ACCEPTANCE_OUTPUT一致。运行命令均在 **server目录**：

```powershell
$taskProc=Get-Process -Id $PID
$taskProc.ProcessorAffinity=3
$taskProc.PriorityClass='Idle'
. ./data/runtime-verification/warlords-native/<新目录>/env.ps1
& 'D:\AI_tools\tools\node\node.exe' tools/prepareAcceptanceClient.mjs --offline
& 'D:\AI_tools\tools\node\node.exe' tools/warlordsAcceptanceBoot.ts --prepare
# 另起同env终端启动真实隔离服务，保留boot日志
& 'D:\AI_tools\tools\node\node.exe' tools/warlordsAcceptanceBoot.ts
# 服务就绪后验证实际HTTP覆盖路由，再运行浏览器
& 'D:\AI_tools\tools\node\node.exe' tools/prepareAcceptanceClient.mjs
& 'D:\AI_tools\tools\node\node.exe' tools/warlordsBrowserAcceptance.cjs
```

冷验必须真正停掉21430对应的Node进程，再以相同env和相同SQLite启动；先核Get-NetTCPConnection的PID和Win32_Process.CommandLine确为tools/warlordsAcceptanceBoot.ts，再停止，勿误杀正式进程。冷启动默认读fixture.restartAt，也可显式WARLORDS_NATIVE_TIME设虚拟时间，必须在World.start前生效，不能先用真实时间启动再回拨到已观察的未来档。

暖验成功后：同库正常停启运行 `--cold`（下一周四预告窗口）；然后真正停启，WARLORDS_NATIVE_TIME设原下一开赛点+1运行 `--expired`；最后再次停启，把runtime time设回此前预告窗口运行 `--rollback`。必须核其结果和当前脚本的日quota/标题字段预期，不沿用未执行的断言。暖冷全程保留实际战报/源资料，回放不得改原待播/邮件或凭据。任何资源abort仅按工具逐个HTTP200和本地同字节SHA核验处理。

## 接下来的顺序

1. 阅读第二轮原生失败截图/报告，修城市入口遮挡同步；用新独立目录做完整暖验，继续同库真实冷启/邮件/到期/回拨验收，实看关键截图。避免重做已通过的底层534项实现。
2. 必要修业务时新增真实失败证据；所有必要修改后跑相关回归、24进程工具，不能只修验收器后直接宣布业务完成。
3. 冻结最终源码/测试/工具树后从server目录执行 `node --test tests/*.test.ts`，2核心/Idle；检查最终非零test count及fail0/skip0。命令结束先收集完整退出码，PowerShell最后Get-Content会把失败盖成0，须保存 `$taskExit=$LASTEXITCODE` 再 `exit $taskExit`。
4. 最终生成实际注册表/协议候选审计（工具 `tools/proto_gap_audit.js --json` / `--md`），以实际结果更新，勿凭167-11猜156。主流程已看654实际处理器。无需运行会写正式存档的旧protocolAudit默认9001工具。
5. 更新逐鹿实施/交付、codex-plan及唯一实施流水 `docs/项目评估与实施计划.md` 和共享入口。分支检查点已获用户授权可持续commit/push，不需再问。
6. 所有最终完整、独立进程、原生暖冷及到期回拨通过后，才合并/push main，核同源码/测试/工具树和合并后相关验证，再勾选步骤8。之后按文档下一个有依据缺口继续，持续目标不因单批完成自动结束。

## 重要边界

- 多个原规则缺原服实据，已明确本地政策：72小时、30秒冻结宽限、60秒准备/30秒战斗展示、预告1800秒、Swiss积分和分配、100初始/低于100补足、1.5倍向下取整、币1:1转名望、膜拜50。不要改文档冒充原服确切规则。
- 原四个称号只对新真实逐鹿奖励有耐回拨撤销，所有旧无来源永久称号并未全库迁移；已在实施文档披露。要补需真实证据和独立事务方案，勿把未知旧来源直接删掉。
- 已测32角色176条录像列表约197ms，仅隔离投影测量；没有做本轮正式容量认证或128角色原生赛事，不夸大为全容量通过。
- 全部实验库/工具输出放忽略的server/data/runtime-verification，不提交SQLite/截图大文件；不删除失败证据。
- 搜索先rg。不要PowerShell把目录通配符传rg当字面文件路径；按目录配-g。读取大客户端常量行用Node定长切片，不能Get-Content第一行把整个巨型JSON/JS倾倒。
- Git中文路径若需枚举，使用NUL分隔；仓库无已发现AGENTS，但新对话仍应核当前规则。不要新建worktree重来，复用现分支与此工作区。
