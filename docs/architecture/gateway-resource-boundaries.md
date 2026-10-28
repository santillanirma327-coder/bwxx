# 网关资源与操作帧边界

2026-10-29，基线为已发布优化主线 `0a35621`，分支 `codex/gateway-resource-boundaries-20261029`。这是服务端权威的网络入口保护，不改变合法业务的费用、奖励、战斗或持久化规则。

已发布业务 `7cc9d02`、主线合并 `a1a52da`，远端 main 引用已核实。合并后在server目录相关31项通过、交付304项通过；最初从根目录误跑导致既有coreSafety两项读错相对配置路径，失败日志单独保留为 `gateway-merged-root-cwd.log`，正确目录复验为 `gateway-merged.log`。

## 已复现问题

- `maxFramesPerSecond` 原按 WebSocket message 递增：一个 message 中拼接20个游戏操作只算1次，拆成10个 message 的单个合法操作却算10次。请求者可以通过合包绕过原有单连接限流。
- 外层 WebSocket 已有16 MiB上限，但游戏协议的32位长度字段没有上限。声明接近4 GiB的内层包可跨多个合法外层 message 持续积压，迟迟不解析或释放。
- 收到非法长度后只发close，关闭握手期间仍保留队列并可能重复处理；业务处理器关闭连接或收到WebSocket close后，同一个已接收缓冲中的尾随操作仍可能执行。
- 反复发送合法的空 continuation 时，正文计数保持0，但每片都留一个Buffer引用，绕过正文大小限制。新增复现连续10000片后实际保留10001个空引用。

## 修复约定

1. 每个**完整游戏协议帧**消耗一次限流额度，半包不消耗，合包逐帧计数，仍按每连接一秒窗口运行。`MAX_FPS=0`仍表示不限，原配置值不变。
2. 超额帧只丢弃正文，不解码、不调业务、不分配正文副本；每个超额窗口只写一次告警，避免攻击流量同时放大日志开销。下一秒恢复正常，连接之间独立。
3. 内层完整包（4字节长度、2字节协议号、正文）同样限制为既有传输上限16 MiB；读齐6字节头即检查，超大以1009关闭，非法短长度以1002关闭。正常拆包仍支持，恰好上限可解析。此规则不意味着单进程具备300人高负载容量保证。
4. 拒绝时立即标记连接不再受理并清空接收状态；关闭握手后不再解析尾随帧。关闭也释放尚未完成的WebSocket分片及计数。
5. 空 continuation 不再保存空Buffer；消息是否已开始由原有 opcode 状态记录。纯空消息仍在FIN时上报一次空正文，空片夹在非空片之间仍按原顺序拼接，未禁止合法空消息。

## 验证与范围

`server/tests/gatewayLimits.test.ts` 使用真实 Gateway / WebSocketConnection，覆盖合包绕限流、拆包误限流、窗口恢复、每连接独立、零值不限、声明超大长度、精确上限、非法短帧、处理器关闭、同TCP块close后尾随数据和10000个空continuation。最初8项中1通过、7失败；补充空分片用例先复现1失败。最终9项通过，加既有网络与coreSafety专项共31项通过。最终全量 `node --test tests/*.test.ts` 为2665通过、0失败、0跳过（66.182秒）；`node tools/verify_handoff.js` 文档和资产检查304项通过。证据保留在 `server/data/runtime-verification/project-optimization/gateway-*.log`，真实客户端/同库冷恢复另外进行发布前复验。

不在本批范围：账号认证、游戏内GM授权、模拟充值改造、持续300在线混合压测。详见[服务端权威架构](server-authoritative.md)。这些保护不能代替身份认证，也不应被描述为完整反作弊系统。

最终源码原生复验已通过：`node tools/runOptimizationAcceptance.cjs` 在独立29780/29781和新建库运行正常两项、真实停服同库冷恢复两项；页面/资源错误均0。根目录 `hangup-stage-award-audit/optimization-1793205285687/`，正常报告 `hangup-stage-browser-1793205286561`，冷报告 `hangup-stage-browser-1793205364897`，汇总日志 `project-optimization/gateway-native.log`。已实际查看冷恢复普通20已领取和旧档40/60横幅截图，隔离服务已正常退出。
