# 未实现榜单空包只读路径（2026-11-10）

状态：失败基线已复现，实现、相关专项、全量及原生暖冷通过，待300负载。负责人Codex，工作分支`codex/continuous-capacity-20261110`，起始主线`c99562b`，持续目标active。

独立SQLite/World/15001测量`server/data/runtime-verification/continuous-20261110-unsupported-rank-baseline.json`：12种未实现类型每次都调用完整榜单投影，单角色夹具每次2次模块SQL读，最终仍空榜；pending膜拜null时type999抛异常且0回包。已有正常空包只读回归不能检出此额外成本与错误依赖。

任务范围：`rank.ts`在已有支持的独立/完整榜单之间明确分流，未实现类型直接使用空评分列表；仅支持膜拜的榜单读取膜拜存档。保持type默认、page/num、自身零分、空desc及is_worship=1的原空包，不新增伪造排名。计划修改协议回归`rankQuery.test.ts`、隔离原生`rankQueryBrowserAcceptance.cjs`，验收文档和持续计划。

先建立20项协议失败基线：12种类型精确空包且零投影/零模块SQL读；SQL和pending坏膜拜；6种本来不支持膜拜的已实现榜单也不依赖坏膜拜。原生增加10种合法但未实现枚举的空包核验，在隔离owner的真实SQL中注入`day=9999-12-31/types=null`，验证type19空包、原数据保持，并在finally还原后继续原战力/主线/头像/成长/冷恢复流程。先执行改前原生基线，再实施并复验专项、全量、原生暖冷与300负载。

已执行改前命令`node --test --test-reporter=tap --test-name-pattern='unimplemented rank|non-worship rank' tests/rankQuery.test.ts`，0/20（565.9648ms），12项失败为投影1对预期0，其余为null的day/includes异常；日志`server/data/runtime-verification/continuous-20261110-empty-rank-baseline.log`。SQL夹具已包含真实必填updated_at，未将夹具构造错误当作产品失败。

原生改前`node tools/runOptimizationAcceptance.cjs --rank`实际退出1；目录`server/data/runtime-verification/rank-query/optimization-1794274976347`、报告`rank-query-browser-1794274977233`。10种正常空包已经返回，注入坏SQL后type19无回包，报告Missing15001，server.log有对应读取includes异常；finally已删除注入的owner模块，服务实际优雅保存退出。首次原生脚本断言误将uint64零值0n与Number0比较，单独留在`continuous-20261110-empty-rank-native-baseline.log`；工具改为Number转换后才执行上述有效改前基线，该工具错误不计作产品缺陷。

实现仅在完整评分分支显式允许守卫荆州/困难塔/四国路径，其他未实现类型直接空列表；常规onQuery仅WORSHIP_TYPES内读取膜拜。支持膜拜的榜单与15006实际奖励路径保持。

## 改后验证

相关命令`node --test --test-reporter=tap tests/rank*.test.ts tests/fightCapacityProjection.test.ts tests/clonePlainSave.test.ts tests/heroPreviewCopy.test.ts tests/hangupChapterProjection.test.ts`，213/0（2211.7153ms），日志`server/data/runtime-verification/continuous-20261110-empty-rank-related.log`。20项原失败均通过；零模块SQL读取指直接榜单处理器的可测范围，不包括网关统一命令前置处理。

原生`node tools/runOptimizationAcceptance.cjs --rank`实际退出0且NATIVE_OK，目录`server/data/runtime-verification/rank-query/optimization-1794275051858`，暖报告`rank-query-browser-1794275054498`、真实重启冷报告`rank-query-browser-1794275086610`均passed=true，各5项通过且errors/nativeErrors/resources全空，server.log的ERROR行0。

暖冷均核10种合法未实现枚举和真实坏膜拜SQL的type19空回包、坏字段未重写及finally还原，再复验原主线30/12、战力榜、头像、真实40→41成长和冷持久。已实看最终冷战力榜截图，榜首26121、本人16244、名次2。

全量命令`node --test --test-reporter=tap tests/*.test.ts`实际退出0，13671/0（142272.0614ms），日志`server/data/runtime-verification/continuous-20261110-empty-rank-full.log`。接下来运行300默认战力榜回归，不用该正常负载宣称未实现榜单的延迟收益。
