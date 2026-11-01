# TypeScript 服务端

2026-11-01 锦囊20033/20036/20038查询已只读，拒绝不留默认档，写入保护坏持久记录，穿脱保留完整metadata与安全拆堆编号，快照失败随事务回滚。完整3355/0、相关及合并275/0、原生正常6/实际冷4通过；业务dc38fa2、合并f73509e，见[锦囊边界验收](../docs/architecture/jinnang-boundaries-20261101.md)。继续预设129xx的持久坏记录/缓存遮蔽审查；跨服候选保持隔离，用户叫停前持续推进。

2026-11-01 玉石六种培养已原子保存，补齐20..29词条，修复失败扣元宝、重复材料刷经验与提交前通知；保护坏档、成本配置和实例返还。完整3251/0、相关及合并121/0，原生培养正常5/实际冷2、穿脱3/2及活动5/5通过；业务3d0bc44、合并899b676，见[玉石培养验收](../docs/architecture/jade-cultivation-atomic-20261101.md)。协作者仍ac98e01，接续未合入活动/跨服候选审查，用户叫停前持续推进。

2026-10-30 军团改名费用、全体成员团名列、军团记录和动态已同事务，公告与动态也原子保存，失败不回成功；在线/离线及保留玩家均同步，保留面板现行200元宝费用。完整2918/0、原生正常1/实际冷3，业务04222a4、合并69daa27，见[改名与公告验收](../docs/architecture/guild-admin-atomic-20261030.md)。接着修正已核实的职位显示、18008编码和原生18021转让链路。

2026-10-30 军团活跃沿用现行最高档奖励规则，面板已与实际奖励、个人已领状态和0..50配置等级一致，满级不再查询不存在行，查询不重置共享存档。完整2908/0、原生正常4/实际冷4，合并相关90/0；业务30f11bc、合并72513dc，见[活跃显示与领取验收](../docs/architecture/guild-active-contract-20261030.md)。继续军团改名/公告等保存回滚和祭祀缺失链路审查。

2026-10-29 擂台赛季排名奖按用户明确的本季主动挑战资格结算：周日21:00锁定排名、23:59积分70%且最低1000，邮件与标记同事务、跨重启防重。完整2898/0，原生正常3/实际冷1及周宝箱回归正常2/冷2通过；业务e54f448、合并c963ab3，见[赛季结算验收](../docs/architecture/arena-season-settlement-20261029.md)。公共实时榜仍展示全部已进入角色；继续军团活跃等级合约与祭祀成员/宝箱修复。

2026-10-29 祭祀扣费、贡献、角色列及共享进度已同事务，今日状态补齐持久化，查询/拒绝不建档。完整2880/0、原生正常3/实际冷3通过，业务67feb07、合并c00ca20，见[祭祀验收](../docs/architecture/guild-fete-durability-20261029.md)；成员归属/宝箱链路另待修，旧捐献记录已注明过期。用户已明确赛季排名奖仅本赛季实际发起挑战者有资格，接着实现结算与防重。

2026-10-29 军团技能两种升级入口和重置均改为原子结算，拒绝不扣半笔费用、存盘失败可完整重试；已用重置次数持久化。完整2872/0、原生正常2/实际冷2通过，业务e391cd1、合并0c8d8b9。见[技能事务验收](../docs/architecture/guild-skills-atomic-20261029.md)。原轮流升级与累计退款规则保留，继续祭祀存档及宝箱协议审查。

2026-10-29 军团活跃进度与成员领奖标记已补齐数据库写入/加载，奖励和标记同事务，部分写入失败可回滚后重试。完整2863/0、合并相关66/0，原客户端协议正常2/实际冷2通过；业务2fdfdc6、合并d41d6f3。见[本批验收](../docs/architecture/guild-active-reward-20261029.md)。截图另查出原有等级/按钮合约错位，尚未声称原生按钮修复；继续核对及处理其余军团存档遗漏。

2026-10-29 升星/魔将/征将候选审查已完成首轮行为复现：真实SQLite下三者均先回领奖成功、后续保存失败则冷读无领取标记；另有查询建档及依赖暖缓存的进度问题。审查14e6b31、合并50a0a0b，未在主线开放这些玩法，运行时仍是完整2856项已验版本。见[候选事务审查](../docs/reverse/activity-candidates-transaction-audit-20261029.md)，继续处理主线明确的奖励事务问题。

2026-10-29 验收工具配置已整理：十个选项及默认入口的端口、脚本、目录、环境和冷入口统一维护，12组选路与旧实现一致、4组非法参数仍拒绝，实际--cycles正常2/冷2通过。业务0c3e941、合并8375f31；运行时无变化，完整测试沿用2856项。见[工具验收](../docs/architecture/acceptance-suite-config-20261029.md)，继续审查其余协作者增量。

2026-10-29 征收旧额度校验已验：损坏次数/时间不能绕过免费或付费额度，查询返回可编码0额度，拒绝不改档或提交pending。完整2856/0、合并相关27/0、原生正常4/实际冷4通过；业务2f4f677、合并f502e48。见[本批验收](../docs/architecture/tax-state-validation-20261029.md)。协作者征收活动仍缺有效首周锚点及排行闭环，未直接开放，继续其余审查。

2026-10-29 擂台对手发现已统一使用在线/退出保存失败时保留的权威玩家，避免按旧SQL积分错选或漏选；不替未参与角色创建擂台存档。完整2854/0、合并相关29/0、原生正常2/实际冷2通过；业务172c2cd、合并7c0b874。见[读取修复验收](../docs/architecture/arena-authoritative-opponents-20261029.md)。赛季发奖资格选项待答，其他协作者增量审查继续。

2026-10-29 擂台周宝箱已验：本周挑战、重置和倒计时共用北京时间周一窗口，旧档已领保留，坏次数不能绕过领奖。完整2852/0、合并相关27/0，原客户端正常2项/实际冷恢复2项通过；业务1541743、合并87f9cd6。见[周宝箱验收](../docs/architecture/arena-week-migration-20261029.md)。继续审查赛季排名与积分结算；候选发奖时间、参赛资格及奖励表存在问题，尚未直接合入。

2026-10-29 挂机VIP与活动周期已验：VIP13按配置34小时/2倍结算；活动展示窗口固定UTC+8，周末起止一致，永久已领记录保留。完整2840/0、合并相关97/0，原客户端正常2项/实际同库冷恢复2项通过；业务f58cf95、合并3d51c2e。见[本批验收](../docs/architecture/cycles-and-rewards-audit-20261029.md)。按[持续计划](../docs/architecture/continuous-development-20261029.md)继续修擂台周周期及旧已领迁移，自动排名发奖候选仍待修正，长时间稳定性暂缓。

最新旧档与集市修复：英雄容量口径统一VIP及已购买格子，矿场旧结构迁移和奖励拒重、六类货源修正已验。完整2825/0，原客户端正常/真实同库重启通过；新增 `node tools/runOptimizationAcceptance.cjs --legacy`，独立19760/19761。原作者提交与追加边界、缓存提案未合入原因见[验收](../docs/architecture/collaborator-fixes-audit-20261029.md)。

2026-10-29九模块职责提取完成，旧导出和单份共享状态保留；完整2798项及模块/称号/竞技场原生与实际重启通过。新增 `node tools/runOptimizationAcceptance.cjs --modules` 使用独立19750/19751和新库；职责表及证据见[本批验收](../docs/architecture/module-responsibilities-20261029.md)，后续按[持续计划](../docs/architecture/continuous-development-20261029.md)审查协作者修复。

最新已完成5分钟无操作下线、同轮进场称号结算合并与英雄列表职责提取，以及可选签名票据/GM授权/关闭模拟商品。完整2798项、四组原客户端和真实重启通过；100高养成批量登录15.40–15.50秒，长时间稳定性按用户要求暂缓。配置和发行登录链接命令见[本批验收](../docs/architecture/idle-login-access-20261029.md)；默认local登录保持兼容，启用ticket需设置可信服务端密钥，正式实例须部署重启后生效。

完整启动、仓库工作方式和文档导航见 [根 README](../README.md)。本目录是唯一运行服务端；`reference/python-server` 仅为历史参考。

大关卡和英雄存档的预览读取现使用兼容普通数据图的独立深复制；其他模块和特殊值继续走原生structuredClone。实现边界、负载及验证命令见[关卡预览复制](../docs/architecture/dungeon-preview-copy.md)和[英雄预览复制](../docs/architecture/hero-preview-copy.md)。不要取消隔离或添加无可靠失效的在线TTL缓存来掩盖排行阻塞。

## 架构

战力计算通过 `dgnEffectiveHeroes` 在单次同步调用内复用龙脉阵容视图；不跨请求缓存成长、配置或时效属性。单英雄接口保留，借用装备结果各自独立，验证与测量见[龙脉阵容复用](../docs/architecture/dragon-projection-reuse.md)。

| 路径 | 职责 |
|---|---|
| `src/start.mjs` | 启用Node.js 24 TypeScript编译缓存并导入服务入口 |
| `src/main.ts` | 读取配置、初始化数据库/配置表/模块、启动 HTTP 与 WS |
| `src/core/config.ts` | 配置文件与环境变量，路径相对 `server/` 解析 |
| `src/db/` | 内置 SQLite、角色模块持久化及事务 |
| `src/net/` | WebSocket、协议编解码、网关派发 |
| `src/data/` | 客户端原配置加载 |
| `src/game/modules/` | 各玩法协议处理器 |
| `src/game/services/` | 战斗、属性、经济、奖励、状态同步等共享逻辑 |
| `src/http/httpServer.ts`、`src/http/staticClient.ts` | API路由和异步流式H5托管 |
| `src/net/byteQueue.ts` | 分段网络接收缓冲，避免TCP碎片拼接时重复复制；WS消息和完整游戏包均受16 MiB上限保护 |
| `tests/`、`tools/` | 单元/集成、联网与原生客户端验收 |

## Windows启动与测试

```powershell
cd server
npm.cmd ci
node tools/checkEnvironment.cjs --browser
node src/start.mjs
# 另开终端，在server目录
node --test tests/*.test.ts
node tools/performanceBench.mjs
node tools/runOptimizationAcceptance.cjs --rank
npm.cmd run bench:capacity -- --levels 50,100,300 --seconds 30 --profile
```

配置依赖 `../client`、`../resources-merged` 和 `data/` 中的运行资料，不能只复制 `src/` 启动。HTTP 9000/WS9001 是默认本地服，批量验收需使用 [隔离流程](../docs/开发与验证.md)。

容量工具自行新建数据库、服务进程和动态端口，结束后真正停服并用同库重启核对全部角色。[已测负载与局限](../docs/architecture/mixed-capacity-validation.md)：300角色短测没有请求失败，但仍有数秒尾延迟，不能据此视为生产容量保证。

## 不应回退的协议约定

- 运行协议默认读取 `data/protocol/`，不是仓库根 `protocol/`；修改表需核对两处。
- `S12066` 通过 `R12011` 下发完整角色数据；属性增量必须在模型初始化后。
- `byte` 的客户端发送/接收编码并不对称，保留 `src/net/codec.ts` 与现有测试的真实口径。
- 经济变更和持久化同事务；失败不发成功包。成功后确保背包、货币、武将和成就能被原生模型即时看见。
- `defaultReply` 当前为 `false`，不能用安全默认成功包掩盖未实现玩法。
- 战斗入场快照、结算 HP 与客户端播放账本分离，不能为了显示而改结算数据。

具体 wire 结构及消费规则查 [逆向资料索引](../docs/reverse/00-INDEX.md)，当前缺口与验收边界查 [唯一流水](../docs/项目评估与实施计划.md)。服务端权威模型与账号认证/GM/真实充值边界见[架构审查](../docs/architecture/server-authoritative.md)。性能基准使用临时数据库，不访问`data/save/`。
