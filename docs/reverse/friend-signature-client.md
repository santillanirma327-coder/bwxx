# 好友签名协议调用

2026-10-28，负责人Codex，分支`codex/friend-signature-client-20261028`，起点`977fec8`，业务`e427bc4`合入`fddf221`，合并相关65/0，已发布。

`reference/third-party/main.beautified.js:12317`真实FriendCtrl.send11803Msg携带signature却发S11802（空查询），导致原方法不保存文字。服务端11803及原收包事件均已存在。当前两份原端只有该方法定义、没有可达的签名编辑界面或调用处；不能把控制器验收称为原按钮验收，也不在此批伪造编辑入口。

范围：双客户端严格局部幂等补丁、原方法VM与真实网络调用、现有服务端签名事务/长度/清空/同区好友查询/冷恢复；独立19500/19501、runtime-verification/friend-signature/专库/覆盖目录，不改GM时钟。保留11802列表更新与所有其他好友事务。后续仍优先处理可达原生入口。

## 结果

- `node tools/patch_friend_signature_client.js`双端只将原方法的S11802改S11803；预检查两份准确模式后写入，重复执行SHA256不变。未改历史reference或新增编辑界面。
- `node --test tests/friendSignatureClient.test.ts`起点4项2失败/2通过，修后4/0。`tests/friend.test.ts`新增4项涵盖Unicode/trim、80码元既有门槛/超长原子拒绝、清空保持关系与赠领记录、写后异常回滚且不通知成功/重试；服务端本次无需改动。
- `node --test tests/friendSignatureClient.test.ts tests/friend.test.ts tests/friendProfile.test.ts`32/0；完整`node --test tests/*.test.ts`2275/0/0跳过，71.83秒，`server/data/runtime-verification/friend-signature-full01.log`。
- 参数化已有好友资料工具，以`node tools/friendProfileBrowserAcceptance.cjs --signature`在19500/19501执行原三项资料回归与真实FriendCtrl方法网络调用共四项：逐包解码确认仅11803一次、本人11800和对方11801同文、超长不改图、空白清空、恢复最终签名。报告`server/data/runtime-verification/friend-signature/friend-profile-browser-1793132237869/report.json`。
- 实际停服同库重启后`node tools/friendProfileBrowserAcceptance.cjs --signature --cold`四项通过，双原客户端读回精确签名。报告`friend-profile-browser-1793132330647/report.json`，页面/派发/资源错误0，原好友截图实看。签名没有可达编辑界面，因此这里是原控制器和网络/存档验收，不是鼠标签名按钮验收。
- 原PID13864/重启PID10540核启动/双端口/专库后均停止，正式端口/数据库/时钟未动；交付197/0，585处理器/0重复。后续优先实际排行榜查询资料/读副作用及原生可达入口，不按静态缺口一律增加处理器。
