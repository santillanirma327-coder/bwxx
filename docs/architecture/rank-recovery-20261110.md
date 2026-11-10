# 榜单初次坏源修复恢复（2026-11-10）

状态：最终实现、专项、全量、原生暖冷、300角色负载及主线集成复验通过。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`621e5a4`，持续目标active。

真实15001战力榜首次构建时，坏pending英雄被正确排除，但缓存只保留成功投影的角色。合法修复后，后续读取仅遍历成功条目，未重新尝试该在线/失败保存保留源，因此直到30秒过期或外部统一失效才恢复。

两项公开协议基线：`node --test --test-reporter=tap --test-name-pattern='initially rejected power' tests/rankQuery.test.ts`，0/2，均失败于“a corrected live source must be retried before the offline cache expires”。日志`server/data/runtime-verification/continuous-20261110-rank-recovery-baseline.log`。主线原已验收结果保持，不将本项未完成结果算作通过。

已修改`rankSnapshots.ts`缓存记录：成功条目仍保留独立快照，初次失败仅保留持久角色身份，后续仅对匹配的在线/失败保存保留源重新投影。离线失败仍遵循30秒缓存或显式失效；不回退到坏源、不重扫全体角色，按原创建顺序返回。失败记录不持有坏Player或坏模块图，不能借用其他区域的错误会话恢复角色。

首版相关命令`node --test --test-reporter=tap tests/rank*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts`，192/0（2114.4738ms）；日志`server/data/runtime-verification/continuous-20261110-rank-recovery-related.log`。新增9项：两个真实协议修复恢复，full/arena/campaign/fc/runningMan/titles六种scope的初次失败、错误身份拒绝、顺序/只读/单次角色扫描，以及离线29999/30000ms和显式失效边界。

首版原生`node tools/runOptimizationAcceptance.cjs --rank`实际退出0，目录`server/data/runtime-verification/rank-query/optimization-1794246524840`，暖报告`rank-query-browser-1794246527652`、冷报告`rank-query-browser-1794246552668`均passed=true，errors/nativeErrors/resources全空。已实看冷启动`02-native-power-detail.png`，真实榜首26121、本人16244且名次2，主线榜30/12、头像详情、真实武将40→41成长与同角色冷持久同时通过。

首版全量`node --test --test-reporter=tap tests/*.test.ts`实际退出0，13650/0（144529.1189ms），日志`server/data/runtime-verification/continuous-20261110-rank-recovery-full.log`。首版`2629294`隔离负载目录`server/data/runtime-verification/mixed-capacity/run-1794246694980`，300培养型30秒默认type2，实际退出0、passed=true，900战斗、0请求与服务端错误、SQL完整性ok、300/300同库冷恢复，事件循环p99为317.19ms、RSS峰值883.97MiB。此结果不替代补充保存修复后的最终验收。

## 后台保存补充边界

复核发现`World.retrySaves()`成功保存后直接移除保留Player，未失效原离线缓存。真实后台tick及15001补充基线为1通过/2失败：原始合法缓存12关，保留源成长到30关，保存失败时仍正确显示30；重试成功SQL已经30，但榜单退回12。初次坏源占位恢复后，也会在成功保存释放保留源时再次消失。命令`node --test --test-reporter=tap --test-name-pattern='initially rejected power|failed background rank saves' tests/rankQuery.test.ts`，日志`server/data/runtime-verification/continuous-20261110-rank-recovery-save-baseline.log`。

已在后台重试全部完成后，对成功释放的保留源统一失效一次榜单；失败时继续保留当前来源、不额外失效。首版300负载完成后才实施`world.ts`改动，避免运行期间来源不一致。补充失败事务、真实tick落盘和成功后查询只读均通过。

## 最终版本验证

- 相关命令在首版命令后增加`tests/logoutPresence.test.ts tests/player*.test.ts`，237/0（2793.7916ms），日志`server/data/runtime-verification/continuous-20261110-rank-recovery-final-related.log`。
- 全量13651/0（151352.7306ms），日志`continuous-20261110-rank-recovery-final-full.log`。
- 原生`--rank`输出NATIVE_OK，目录`server/data/runtime-verification/rank-query/optimization-1794247008367`；暖报告`rank-query-browser-1794247011219`、真实重启冷报告`rank-query-browser-1794247045708`均passed=true，errors/nativeErrors/resources全空。已实看最终冷战力榜截图，榜首26121、本人16244且名次2；原生主线30/12、头像详情、真实成长及重启持久同时通过。
- 坏pending的复现和修复恢复由真实World/Repo的协议测试验证；原生用于复验榜单显示、即时合法成长、查询只读与重启持久，不将常规原生流程标为已注入坏pending。

最终运行时提交`8387cc6`，`server/src`树`d2f0ce284973fd4b59ec7e65acbb79358dbbace6`。命令`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated`，隔离目录`server/data/runtime-verification/mixed-capacity/run-1794274357545`；实际退出0，于`2026-11-10T01:37:31.647Z`完成、passed=true、failures/serverErrors全空。

300角色、10051条命令、900场战斗（900胜）及900次实际type2查询完成；333.37条/秒，事件循环p95/p99/max为157.16/302.25/881.85ms，RSS峰值844.02MiB，CPU23.391秒。主线进度/培养存档落盘核300角色、300关卡、900战斗且SQL quick_check为ok；培养夹具每人88武将、6上阵、1000历史，300/300同库真实重启冷恢复。父进程和首启/冷启服务均为默认execArgv空、V8总堆4288MiB。

报告来源SHA-256为`4cbe5df3cfcb72878b063f3d0d65168ba3f5c094b6213821bdd167ef39b1eb0a`，结束后985个来源文件逐一核对无差异。本轮用于验证正常大存档下的恢复改动没有阻止完整流程，不将短测视作长期容量结论，也不据单轮RSS变化宣称优化收益。

主线合并`100cc70`，运行时树与已验收实施分支一致。合并后在最终相关命令追加`tests/capacity*.test.ts`，246/0（3309.0232ms），日志`server/data/runtime-verification/continuous-20261110-rank-recovery-merged.log`。

下一步审查已测量的未实现榜单多余完整投影及无关膜拜坏源导致无空回包的问题。独立SQLite/World/15001本地证据`server/data/runtime-verification/continuous-20261110-unsupported-rank-baseline.json`：12种未实现类型每次仍调用1次完整投影，单角色夹具每次2次模块SQL读，均空榜；pending膜拜null时type999抛异常且0回包。此为下一批基线，未计入本批通过结果。
