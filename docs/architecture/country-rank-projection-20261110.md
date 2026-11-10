# 四国排行榜独立进度投影（2026-11-10）

状态：实际World/Repo公开协议基线已复现，尚未修改运行时。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`f5a5112e`，持续目标active。

实际S15001 type21..24中，健康查询者各国12层、目标各国30层；目标仅pending英雄损坏时，四榜总数均2→1、本人名次2→1。独立`getDungeonSave(previewPlayer(target)).his`仍可正确读各国30层；修复英雄后四榜恢复，SQL角色/模块/全局始终不变。证据`server/data/runtime-verification/countryRankWorldBaseline20261110.mjs`、`continuous-20261110-country-rank-world-baseline.json`和同名log，版本`f5a5112e67d88d639a1104f6ff4c380ce3e94342`。

当前四国type21..24是剩余完整摘要读者，逐角色额外计算战力/主线/竞技场/普通塔/困难塔后再次读取副本历史。先补实际World公开协议失败回归，保留原getDungeonSave必要校验、旧数据迁移、无时钟不推进日界、各国不同的108..111编号段与1..600层、正数/区域/排序/分页/自身空desc/非膜拜契约、在线未标记成长、失败保存保留/成功释放与30秒离线缓存；再决定独立只读范围及跨四榜同批复用。

预计涉及`rankSnapshots.ts`、`world.ts`、`rankQueryBatch.ts`、`rank.ts`，以及对应测试和容量/原生验收工具。先固定type21..24培养型合成通关夹具（不称本次实战赚取），工具烟测后建立正式300改前；运行时改后补相关/全量、原生四国实际按钮暖/真实冷、同参数300真实回包/SQL进度/逐角色冷榜及来源指纹。所有验收实际执行后再标通过，内存与长期容量继续保留。

新增`countryRankProjection.test.ts`真实World/Repo/RankModule公开入口25项，改前16通过/9失败（634.5437ms）：四国分别合法不同成绩受坏英雄隐藏及读取无关模块各4项失败，四国网络查询尚未共享投影1项失败。其余各国不同编号/成绩、本服正数、分页/自身/空desc/非膜拜、必要坏副本pending/SQL及修复、旧稀疏历史/旧日界只读、在线未标记/写后失败保留/成功保存释放、离线30秒缓存均通过。日志`server/data/runtime-verification/continuous-20261110-country-rank-baseline.log`。尚未改运行时，下一步固定容量工具与改前300基线。

补四国各自的1/600层边界、0计数、编号段起点/601越界及无关普通塔历史回归，总29项改前20通过/9失败（644.1301ms），原九项失败保持，日志`continuous-20261110-country-rank-boundary-baseline.log`。工具新增type21..24培养型合成已存通关，按角色序号1..600配置层号、1000原历史加1条本国记录；完整本国记录JSON与其他三国无误入、姓名/次序/自身/空desc及逐角色冷榜核对，默认其他场景保持。工具21/0（1464.2929ms），四种榜型分别双角色3秒显式活跃烟测通过，实际战斗各2/SQL完整性ok/本国JSON各2/冷登录与冷榜各2。烟测日志`continuous-20261110-country-21-smoke.log`至`...-24-smoke.log`。正式容量选择type21（四国共用范围仍以四种实际协议/原生各自验证），待相同工具改前后对照；尚未修改运行时。
