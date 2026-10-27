# 好友查询资料与存档副作用

2026-10-28，负责人Codex，分支`codex/friend-profile-readonly-20261028`，起点`4f37bca`，业务`b5dc1db`，合入`e9cabaa`；合并相关68/0，已发布。

现FriendModule所有查询走Player.commitMutation，会提前保存本人与操作无关的待落盘模块；profile直接以真实在线Player计算战力/外观，也可能初始化并弄脏对手。好友列表、搜索、推荐/申请还使用旧数据库行的基础资料、硬编码头像100001与空城市。

范围：查询11800/11801/11802/11808/11810/11811与统一profile；复用previewPlayer读真实即时资料，保持在线/离线及12064一致。查询同日不写玩家或关系图，不凭搜索创造持久关系节点。旧有上海跨日清空赠领记录/收件箱必须仍原子落盘，且不保存其他玩家模块；该真实规则有既有测试，不能以只读名义删除。11803签名、申请/同意/屏蔽及赠送/领取保留原事务。

预计文件：friend.ts、新friendProfile.test.ts、原生工具增量或专用工具及本文。验收：查询前后双方SQL/脏状态/待保存数据、真实实时头像/城市/等级/战力、无默认模块污染、陈旧session/外区污染、日轮转成功/失败及既有经济回归、冷重连原好友列表/资料点击。独立19490/19491与runtime-verification/friend-profile/库/覆盖目录，无GM时钟修改。

## 实施与验证

- 六种查询隔离Player事务，使用临时关系节点和隔离Player投影；即时在线行/模块与离线存档均读真实头像、城市和同阵容战力。11811申请过滤实际外区角色及陈旧session。上海跨日只保存已存在图的日重置快照，查询增加的临时节点不落盘，失败不发成功列表。
- 起点新增9项1通过/8失败；最终`node --test tests/friendProfile.test.ts`11/0，覆盖全部查询、双方待落盘/SQL/脏标记、在线即时资料、在线离线一致、缺图不创建、外区/陈旧session、跨日成功与写后异常回滚。
- 既有11804回滚测试以前靠11801查询偷偷建图，改为fixture显式预置同日空图，原货币/图/对端通知断言保留。`node --test tests/friendProfile.test.ts tests/friend.test.ts tests/privateChat.test.ts`第一轮35项34/1，仅该fixture前置失败；修后35/0，再增加两项专项。最终完整`node --test tests/*.test.ts`2267/0/0跳过，63.64秒，证据`server/data/runtime-verification/friend-profile-full01.log`。
- 原生`node tools/friendProfileBrowserAcceptance.cjs`正常三项通过：六查询不写离线目标和图；真实好友行头像/8676战力；实际鼠标点头像精确12064资料；第二客户端登入正确切在线。报告`server/data/runtime-verification/friend-profile/friend-profile-browser-1793131831367/report.json`。
- 实际停止服务再以同库重启，`node tools/friendProfileBrowserAcceptance.cjs --cold`冷三项通过，报告`friend-profile-browser-1793131909813/report.json`。原生头像/资料/在线/冷列表截图已实际查看；最终页面/派发/资源错误0。不使用GM改时钟。
- 工具初次语法及12064误读id（真实字段rid）的验收脚本错误已修正，不改变业务/断言。误给旧protocolAudit传--help被当作URL失败，未运行到游戏；改用`node ../tools/proto_gap_audit.js`真实注册审计585/0重复，184静态候选、409发送表未注册。交付检查195/0。
- 独立game01.db、client01、19490/19491；自有原PID13432和冷PID7452均核启动时间/双端口/库归属后停止。后台启动命令被执行策略拒绝后改为前台受管会话，未申请额外权限，正式环境未动。

查询只读不等于关系/经济只读，申请、同意、赠送/领取仍走原Player提交事务；现有每日50次领取、本地每次10友情点规则未更改。下一批复核原生签名入口：真实FriendCtrl.send11803Msg错误发送S11802，服务端11803现有实现尚不能被原按钮正常触发。
