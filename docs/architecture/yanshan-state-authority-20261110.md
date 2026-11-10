# 炎山存档来源与领奖证据保护（2026-11-10）

状态：来源保护已实施，工作分支验证中，尚未合入main。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`6fd7f008`，持续目标active。本批优先级为已复现的经济/持久化问题。

## 实际问题

在健康暖缓存中预置合法12星、未领10星档，实际SQL另已记录starClaimed=[10]；发S11336 {star:10}仍成功res=1，1000140材料0→500，SQL已领记录保持[10]但再次发奖。另一独立内存数据库中将实际SQL改为损坏JSON，保留健康暖缓存，同请求仍res=1并发500，损坏SQL被健康缓存覆盖成已领记录。均使用实际World/Repo/Player/YanshanModule公开注册入口，未改正式实例。

复现版本`890f9832f3c2a2d0660b3ab39531e327a09d03c8`，src为已验收`233688659cef8db13c0b4a2a912fd3f6e88dac96`；脚本`server/data/runtime-verification/yanshanSourceProbe20261110.mjs`，结果`continuous-20261110-yanshan-source-probe.json`及同名log。现getYanshanSave直接使用Player.get的缓存/默认值，没有实际SQL与pending的来源/领奖回退校验；已有事务可回滚写入失败，但不能阻止错误来源发出有效奖励。

## 回归与实施范围

新增`server/tests/yanshanStateAuthority.test.ts`8项实际World/Repo回归：SQL已领星档、坏SQL、负星数SQL、显式dirty领奖回退、SQL已领终点箱、合法500一次及fresh Player保持、saveAll保护、fresh Repo/Player未访问getter前的后台保存。改前1通过/7失败（548.2455ms），合法领取及重复拒绝通过；失败日志`server/data/runtime-verification/continuous-20261110-yanshan-authority-baseline.log`。尚未改运行时，失败回归只在工作分支。

预计涉及新增状态校验服务、`yanshan.ts`、`player.ts`、`login.ts`，必要时World提供实际时钟/配置绑定，以及专项/原生验收工具。实施前先梳理真实存档和原迁移/周期行为：

- 查询/操作必须核本角色实际SQL及pending，损坏或与已领证据冲突时拒绝，不以暖副本覆盖坏/新来源，不丢无关dirty。
- 后台flush/saveAll/登出/顶号和fresh Repo/Player也须保护已领证据，登录在角色绑定/踢旧会话之前拒绝坏源。
- 保留合法10星500、终点奖励、两队布阵、真实战斗/星条件、旧可选字段和已证明的旧格式。不能仅靠严苛新schema让原合法档失效。
- 原每周/最高档重置、满星全领取推进和未领取延期须继续；不可回退边界按实际轮次及世界时钟界定，不能简单禁止合法重置，也不能允许伪造未来周期绕过领奖证据。
- 维持11330/11337等原响应/无响应契约，失败不排成功通知/不改存档；修复来源后可重试，经济与进度仍在同一事务持久化。

验收需补必要边界/回退/周界与回拨/坏源修复/失败事务/冷登录，运行相关和全量，并用隔离原生炎山暖/真实停服同库冷验证实际领奖拒绝/修复后精确奖励、界面错误与持久状态。涉及共享Player/登录绑定时复验相应已有来源保护；完成后才合入主线。512堆候选保持隔离结论，正式启动参数不变。

## 工作分支实施与验证（进行中）

新增`yanshanStateValidation.ts`：独立核验真实SQL和pending，保护星档、终点箱、首通、星数与条件的不可回退证据。Player构造即注册Repo写保护，覆盖未调用getter的fresh Repo、后台flush/saveAll和其他事务；getter和变更入口核验实际来源；登录在绑定/踢旧会话前拒绝坏源。保留可选旧字段，未改变排行26的只读标量提供器。

同轮不得删除已获证据；周重置只允许旧边界已到、无待领奖、推进到实际时钟下一周界且清空当前轮；历史轮证据继续保留。满星全领取的难度推进保留旧轮。时钟由所属Player提供，协议/登录绑定实际world.now，fresh Player不覆盖同Repo已有时钟。原周期测试改为首次写入前造未领取/旧档，损坏排行测试显式写坏SQL；不再通过生产保存API回退已领取状态来造数。

新增`--yanshan-state-authority`原生暖/停服同库冷套件（21270/21271），待实际执行与截图复核。初版全量13836/13836通过（129076.3068ms，`continuous-20261110-yanshan-full.log`）；随后补足fresh Repo时钟绑定与回归，最终相关770/770通过（5970.0521ms，`continuous-20261110-yanshan-related.log`），包含炎山、已有困难塔/活动来源、排行与容量造数。最终版本全量和原生验收待补，尚不据初版全量宣称最终版本全量通过。
