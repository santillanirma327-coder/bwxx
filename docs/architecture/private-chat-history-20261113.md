# 私聊持久历史与本方删除（2026-11-13，实施中）

负责人 Codex；分支 `codex/private-chat-history-20261113`，基线 `14a4b872`，接续持续计划步骤15。当前尚未完成原生及最终回归验收，不计交付。

目标：优先补齐8827已有内容、逐步达到相近可玩性。此次恢复实际在线收发过的私聊，在原10413.arr2恢复本方历史，原10414仅删除请求者自己的会话副本；不伪造不存在的R10414。

原始依据：`reference/third-party/main.beautified.js` 的 `ChatCtrl.send10414`、`ChatPrivateRenderer.closeBtnClick/deletePrivatePerson`、`ChatModel.scmd10413Handler`；实际部署 `server/data/protocol/send.json` 和 `recv.json`。原删除按钮先删除本机模型再发送10414；恢复需兼容11801联系人先到及后到两种顺序。

已接续并推送工作分支的实现：独立SQL双副本和时钟、保存后再通知、10413只读快照、10414本方删除、11801真实陌生人type2资料、两份部署客户端快照替换及迟到资料恢复。原离线发送拒绝、双方屏蔽和跨区限制保持。

本地政策（原服未核实）：每方最近100条、30天可读取窗口；写入时清理过期副本，查询不物理删除，休眠数据库中的旧行不承诺自动擦除。这不是原服规则声明。仅保存实际接受的在线消息，不补造旧历史。单方删除不删除另一方副本，后续实际新消息可重建会话；删除不清除反回拨时钟。

计划与验收：

- [x] 阅读文档、核对分支/远端并保留已有改动；本聊天建立active持续goal。
- [x] 当前首轮四文件专项 `37/0`，日志 `server/data/runtime-verification/private-history/initial-1794543874253.stdout.log`；此轮包含原私聊边界和两份原客户端模型。
- [x] 扩大相关149/0（5189.7335ms），包含双副本原子保存、通知异常、删除幂等及失败重试、实际SQL身份/损坏来源、保留上限、隐私和无关pending；日志 `private-history/expanded-1794543967763.stdout.log`。
- [x] 最终八个独立Node进程：真实消息建立、冷恢复、删除写后故障与原会话恢复、单方删除、再冷恢复、新消息、时钟回拨/过期全部通过；`private-history-recovery/run-oDwt4P/report.json`。
- [ ] 隔离原生双客户端：真实鼠标收发、两种联系人时序、重复快照不叠加、原删除按钮/确认框、真正停服同库恢复及另一方历史保持，实看截图。
- [ ] 冻结业务树完整回归、相关回归、审查/推送/主线同树集成与合并后验证；集中更新唯一流水和共享入口。

测试预算沿用affinity3/Idle、浏览器串行；正式9000/9001、玩家库和系统时钟保持。

首轮完整回归 `node --test tests/*.test.ts` 已结束：15840通过/1失败/0跳过，1120489.4946ms，唯一日志 `private-history/full-1794544131553.stdout.log`。唯一失败是下述已复现修复的旧补丁工具，不计完整通过。

修复冻结 `7f723c21` 的完整回归曾由包装PID8392运行；因下述删除失败恢复的真实缺口需要改源码，已核实进程树后主动停止。仅5824个部分通过标记/0失败，无完整summary，不能计最终通过。原日志 `private-history/full-final-7f723c21.stdout.log`、`.stderr.log` 和 `.aborted.json`/`.aborted-processes.json` 保留。此前扩大相关169/0/0跳过（12276.5387ms）见 `private-history/final-related.stdout.log`，新版本结果以下述172项为准。

2026-11-13 删除故障后原生可操作性补修：原 `deletePrivatePerson` 在发10414前会清本地联系人/正文，旧实现SQL回滚后只回12199，原会话无法在原界面重试。新增实际服务端回归1失败、两部署客户端原删除/恢复方法验证通过，见 `private-history/delete-recovery-red.stdout.log`。拒绝后现在通过既有10413回发本方权威快照，恢复原联系人和正文，不伪造R10414；成功删除继续回真实剩余快照，坏源刷新仍拒绝而不造数据。

补修扩大相关172/0/0跳过（8919.6746ms），`private-history/delete-recovery-related.stdout.log`；新八独立Node进程全部通过，`private-history-recovery/run-oDwt4P/report.json`，含实际DELETE写后故障返回原两条权威历史、随后另一进程成功删除/冷读及单方隔离。源码变更后需重新冻结完整回归，未提前计通过。

补修冻结业务 `224ba69a` 已推送工作分支。新完整回归由包装PID21496运行，源/测试/客户端/补丁与恢复工具12文件指纹为 `private-history/full-final-224ba69a.manifest.json`；日志 `full-final-224ba69a.stdout.log`/`.stderr.log`，完成写 `.exitcode`，当前运行中。原生仍因已记录审批拒绝未执行，主线未合入。

最终完整回归现已通过：冻结 `224ba69a`，**15844通过/0失败/0跳过**（1126761.0757ms），`private-history/full-final-224ba69a.stdout.log` 最终summary与独立 `.exitcode=0` 已实际读取；原包装PID21496已结束，不再重跑。12文件SHA256未变，HEAD的server/src、server/tests、server/tools、tools、client及server/data/acceptance-client六树与冻结提交逐项一致，审查记录 `private-history/full-final-224ba69a.verified.json`。最终相关172/0和八进程证据保持有效。剩余仍为原生双客户端鼠标/真正停服同库冷启及截图、主线集成/合并后复验/共享交付，步骤15不提前勾选。

首轮完整回归发现旧 `patch_guild_recruit_client.js` 不认识新私聊快照计数器，`guildRecruitClient.test.ts` 的补丁幂等测试实际失败1项；独立复现6/1。补新增严格有界 `patch_private_history_client.js`，从基线原四个方法可精确重建当前部署客户端；旧招募/聊天历史补丁只接受完整已知新处理器，不宽泛忽略任意变化。修复后原相关31/0（1087.926ms），手工核新补丁重复应用和基线重建均逐字节一致。补丁工具及新增回归改变后需重跑最终完整回归，本轮保留为失败证据，不能计成功。

业务冻结提交 `620dfb06` 已推送工作分支并核远端引用一致。完整回归的八个源码/测试/客户端文件SHA256快照为 `private-history/full-1794544131553.manifest.json`，中途复核无变化；主线未合入。下一批只读社交候选及真实BOSS历史缺口复现见[审查](../reverse/social-candidates-audit-20261113.md)。

原生验收工具 `privateChatHistoryAcceptanceBoot.ts`、`privateChatHistoryBrowserAcceptance.cjs` 已完成 `node --check`。计划使用隔离21480/21481、独立数据库及覆盖客户端，三阶段warm/cold/cold-deleted，每阶段真正停服换进程。当前启动命令被自动审批拒绝，只返回“blocked by policy”而无细项；没有启动该服务，没有原生验收结论。独立进程SQLite验证不能替代真实原生截图及停服验收，步骤15与主线发布保持待完成。

持续推进的独立下一批位于受管理工作区 `C:/Users/99034/.codex/worktrees/boss-history-20261113/bwxx-unified`，分支 `codex/boss-history-20261113`：业务1d737839、文档c231691a已推，相关52/0及最终五进程通过；BOSS完整与原生未完成。它基于原main14a4b872，不含本分支私聊业务，不能互用全量结论。原工作区仍 `D:/AI_project/bwxx-unified`，最终私聊回归从该处继续读取；当前聊天goal active，无重复自动化。
