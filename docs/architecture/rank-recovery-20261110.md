# 榜单初次坏源修复恢复（2026-11-10）

状态：实现、专项、全量与原生暖冷通过，待300角色负载。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`621e5a4`，持续目标active。

真实15001战力榜首次构建时，坏pending英雄被正确排除，但缓存只保留成功投影的角色。合法修复后，后续读取仅遍历成功条目，未重新尝试该在线/失败保存保留源，因此直到30秒过期或外部统一失效才恢复。

两项公开协议基线：`node --test --test-reporter=tap --test-name-pattern='initially rejected power' tests/rankQuery.test.ts`，0/2，均失败于“a corrected live source must be retried before the offline cache expires”。日志`server/data/runtime-verification/continuous-20261110-rank-recovery-baseline.log`。主线原已验收结果保持，不将本项未完成结果算作通过。

已修改`rankSnapshots.ts`缓存记录：成功条目仍保留独立快照，初次失败仅保留持久角色身份，后续仅对匹配的在线/失败保存保留源重新投影。离线失败仍遵循30秒缓存或显式失效；不回退到坏源、不重扫全体角色，按原创建顺序返回。失败记录不持有坏Player或坏模块图，不能借用其他区域的错误会话恢复角色。

相关命令`node --test --test-reporter=tap tests/rank*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts`，192/0（2114.4738ms）；日志`server/data/runtime-verification/continuous-20261110-rank-recovery-related.log`。新增9项：两个真实协议修复恢复，full/arena/campaign/fc/runningMan/titles六种scope的初次失败、错误身份拒绝、顺序/只读/单次角色扫描，以及离线29999/30000ms和显式失效边界。

原生`node tools/runOptimizationAcceptance.cjs --rank`实际退出0，目录`server/data/runtime-verification/rank-query/optimization-1794246524840`，暖报告`rank-query-browser-1794246527652`、冷报告`rank-query-browser-1794246552668`均passed=true，errors/nativeErrors/resources全空。已实看冷启动`02-native-power-detail.png`，真实榜首26121、本人16244且名次2，主线榜30/12、头像详情、真实武将40→41成长与同角色冷持久同时通过。

全量`node --test --test-reporter=tap tests/*.test.ts`实际退出0，13650/0（144529.1189ms），日志`server/data/runtime-verification/continuous-20261110-rank-recovery-full.log`。坏pending的复现和修复恢复由真实World/Repo的协议测试验证；原生用于复验真实榜单显示、即时合法成长、查询只读与重启持久，不把常规原生流程标为已注入坏pending。下一步300默认战力榜负载，最后同步主线。
