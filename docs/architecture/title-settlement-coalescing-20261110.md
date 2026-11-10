# 世界与查询称号结算同批复用（2026-11-10）

状态：实际World/Session/TitleModule暖状态重复投影基线已复现，尚未修改运行时。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起点主线`9ff4623`，持续目标active。

容量采样`mixed-capacity/run-1794295648782/cpu-login-300.cpuprofile`中，settleRankTitles同时来自称号查询批flush、World失效定时器、World.tick。调用路径分别有33472、31741、3058个包含子调用的采样点，代表采样开销而非调用次数；分析`continuous-20261110-title-login-control-profile.json`，源profile SHA256为`b67eddc1e4fdd2bca3ed8e30de248c5e18afd626d0b93c9292632304c5217652`。仅凭采样不能判断哪些重算必要，故先补真实逻辑证据。

在主线`9ff462343073264118e18f00dad75e16f2ab6e0f`，实际World、真实Session、两名真实SQL角色及原TitleModule先完成授予并确认存档稳定；然后独立执行World.invalidateRank、两名角色onEnter（deferReadQueries=true）、两者同轮组合。结果：定时结算单独一次titles投影；两人查询单独一次；组合两次。三种场景SQL均不变，组合每人恰好一份12211列表。证据为本机忽略目录`server/data/runtime-verification/titleSettlementOverlapBaseline20261110.mjs`、`continuous-20261110-title-settlement-overlap-baseline.json`及同名log。该基线排除了“刚授予后属性变化必须再算一次”的场景。

计划先建立公开入口回归，再让同一事件循环批次共享世界与查询的结算工作。保留同步榜缓存失效、真实SQL/pending及事务资格、当前focus续期范围、唯一资格转移、授予后必要重算、请求列表恰好一次、连接关闭/角色切换/entryGeneration取消、跨World隔离与停止清理。不能引入跨请求战力结果缓存，也不能为减少次数删除变化后必要的结算。

验收包括无变更暖数据组合次数、授予/失去资格与即时成长、过期/续期、保存写后失败回滚及重试、取消/停服/独立World；相关与全量、原生称号转移/榜单/真实冷恢复，以及显式活跃场景的同工具300负载/冷恢复。容量的登录147.25秒、RSS936.16MiB与事件循环p99 634.91ms仍是前序已观测限制，不预先宣称收益。
