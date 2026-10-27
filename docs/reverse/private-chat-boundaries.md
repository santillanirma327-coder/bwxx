# 私聊目标与屏蔽边界

2026-10-28，负责人 Codex，分支 codex/social-boundaries-audit-20261028，起点 db416e1。

## 范围与验收

- 修复10402按全局在线表直接转发、客户端伪造平台/区号、非整数ID可触发BigInt异常，以及未检查持久好友黑名单的问题。
- 依据原生ChatCtrl.Send10402/On10402、ChatModel.AppendPrivateMsg与原始error_code_data核实契约；10402只有消息本体，没有res字段。
- 预计修改server/src/game/modules/chat.ts、新增专项测试与隔离双客户端工具。好友关系只读，不借查询触发每日轮换或写库。
- 验收同区真实双人收发、平台/区号伪造与跨区拒绝、自聊/非法/不存在ID安全拒绝、双方屏蔽与解除后恢复、离线无伪成功、落盘后新世界仍屏蔽；相关回归及必要全套。
- 不扩展私聊持久历史、离线投递、跨服私聊或缓存装备私聊发布；10414与11809不因静态引用盲目注册。
- 使用独立runtime-verification/private-chat/数据库、客户端和19440/19441；正式9000/9001、原账号与时钟保持原状。

## 原始证据

- reference/third-party/main.beautified.js约4851：10402带完整目标id/platform/zone_id；约157563：AppendPrivateMsg按好友type=1丢弃来信。
- 原错误码1008007=对方不在线、1008008=不能跟自己聊天、1013001=不存在该玩家、228=前端参数有误。1013006明确描述好友申请，不能当私聊屏蔽提示。
- 起点onPrivateChat仅用toNumber与world.getOnline，无真实角色/区服/屏蔽校验；不在线时返回含【对方不在线】的10402消息，原客户端仍会将其作为已发消息缓存。

## 实现与验证

10402先检查协议类型与安全正整数ID、完整平台/区服，读取真实角色并要求同区，再只读持久friend:zone两侧blocked。仅真实在线且身份/区服相符的session可以收消息，随后给发送者原包回显。双方任意一侧屏蔽均拒绝；关系JSON损坏/读取异常安全拒绝，不修写好友图。原错误表没有私聊专用屏蔽文案，暂用真实通用228，不挪用明确描述好友申请的1013006。

自聊1008008、不存在1013001、离线1008007均走原12199提示，不再把失败包装成成功10402。原生客户端无需补丁。私聊本身不保存玩家、不轮换每日好友状态，也不增加持久聊天历史。

- 起点专项8项实际2通过/6失败，已复现跨区与伪平台送达、非法ID/自聊/离线假成功及双方屏蔽绕过。修复后扩充为12/0，包括实际SQLite关闭/重开后新世界、坏关系JSON、陈旧session与严格元数据。
- `node --test tests/privateChat.test.ts tests/friend.test.ts tests/heroShare.test.ts tests/equipmentShare.test.ts tests/chatHistoryClient.test.ts`中间68/0；最终专项12/0。
- `node --test tests/*.test.ts`完整2210/0/0跳过，61.74秒，日志`server/data/runtime-verification/private-chat-full01.log`。
- 19440/19441、`data/runtime-verification/private-chat/game01.db`、独立client01，运行`node tools/privateChatBrowserAcceptance.cjs`最终七组通过。报告`server/data/runtime-verification/private-chat/private-chat-browser-1793122199197/report.json`。
- 两原生客户端真实鼠标发送与回复，原11806/11807屏蔽/解除、两侧屏蔽、真实协议伪平台/区号/自聊/不存在/离线及原提示文字、双端冷登录保持屏蔽均通过。消息/回复截图已实际查看，页面/派发/资源错误0。
- 工具首次把大于32位的角色ID误放int64低位，导致实际请求被正确判为不存在；已按高低32位构造修正。第二次错误捕获GlobalCtrl.showErrorMsg，而原12199实际调用ViewMgr.showTips，已修工具并断言真实四种原提示文案；不将两次失败报告当最终。

原始账号、DB、截图和报告留在本机忽略目录。注册处理器仍584/0重复，本批没有新增协议。合并后验证与服务停止记录见项目流水。
