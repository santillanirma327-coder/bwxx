# 陌生人私聊入口与真实外观

2026-10-28，负责人Codex，codex/private-inbox-audit-20261028，起点a95f67d。

原AppendPrivateMsg只在FriendCtrl.friend_list找到发送者时addPrivatePerson。陌生人10402虽进入privateChatContentList，但没有联系人，原私聊页无法选中和回复。此前双端验收预先给双方添加联系人，未覆盖首次来信。服务端10402同时固定face=0、guild空、looks空，导致原生头像空白。

范围：两客户端仅从真实收到的非本人10402补内存联系人，保留黑名单过滤/现有好友信息/原消息缓存与未读事件；服务端从发送者当前外观生成只读快照。预计修改chat.ts、两客户端、幂等补丁、专项与原生验收工具。

验收：初次陌生来信在不预置接收方联系人的情况下生成精确目标、真实头像和可回复入口；自回显不创建本人、重复消息不增联系人、屏蔽仍过滤、冷登录不伪造历史。验证无真实玩家模块/脏状态/数据库写入，以及相关全套。隔离19450/19451、runtime-verification/private-inbox/专用库/覆盖目录，不触正式服务及原账号。

## 完成验证

两客户端AppendPrivateMsg在原黑名单判断内，好友资料不存在且发送者不是本人时，使用真实10402发送者id/platform/zone_id/name/lev/sex/looks创建联系人。仍走原addPrivatePerson去重、未读与展示事件，既有好友资料优先；本人回显不创建本人联系人。`node tools/patch_private_inbox_client.js`可幂等重放，已执行两次。仅清理同一修改行原有尾空白，未格式化整个客户端。

服务端10402用previewPlayer隔离投影buildLooks，face取实际头像、guild取真实军团名；实时未落盘换装也可显示，不初始化真实look存档，不保存或污染脏状态。

- 双客户端VM专项最初8项4通过/4失败，明确陌生人列表0而应为1；修后8/0。服务端外观专项1/0，既有私聊12/0保持，共13/0。
- 相关`node --test tests/privateChat.test.ts tests/privateInboxClient.test.ts tests/friend.test.ts tests/chatHistoryClient.test.ts tests/heroShare.test.ts tests/equipmentShare.test.ts`81/0。
- 完整`node --test tests/*.test.ts`2219/0/0跳过，67.37秒，日志`server/data/runtime-verification/private-inbox-full01.log`。
- 隔离19450/19451、private-inbox/game01.db、client01，`node tools/privateChatBrowserAcceptance.cjs --stranger`最终八项通过。报告`server/data/runtime-verification/private-inbox/private-chat-browser-1793123253284/report.json`。
- 接收方初始联系人为空；真实发送后生成准确64位id、平台/区号、完整真实外观及未读联系人，真实鼠标点击名称直接回复成功。两侧屏蔽/解除、原五类错误/提示和双冷登录均再次通过。两张最终截图实看，头像与双向正文可见，页面/派发/资源错误0。
- 首次原生工具点联系人contentGroup正中碰到头像，原生正确打开玩家资料，遮挡后续发送；已改点名称，完整重跑。失败报告不算最终。

本批不新增协议，仍584处理器/0重复；不扩展私聊持久化或离线消息。合并版本、相关复验与退役信息见项目流水。
