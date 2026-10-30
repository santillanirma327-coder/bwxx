# 擂台浅格式旧档迁移复核（2026-10-30）

基线main b5c2434，分支codex/arena-legacy-season-20261030，复核协作者e4c63d3（远端1567ab7）。旧版6bcd7c3使用同一个arena:season:<zone>键存储仅start/end/settled的浅格式，当前严格version1解码会保留并报错。主线10项初始回归2通过/8失败，证据arena-legacy-main-baseline.log；通过项是原有坏档/冲突拒绝，不当新增修复。

候选迁移也实际复现了问题：将原e4c63d3放入忽略目录，重写相对导入为原服务绝对URL，主线运行时代码未替换；同一SQLite回归在候选成功迁移后调用真实recordArenaSeason，新的主动挑战仍得到entries=[]，而非该角色。证据server/data/runtime-verification/arena-legacy-audit/candidate-current-challenge.log。原因是候选不分时间统一award=unobserved，后续recordArenaSeason不会记录本周任何挑战；故不整体照搬候选。

最终只识别经旧源码核实的精确三字段、布尔settled、合法整数、UTC+8零点、旧纪元七日边界及整七日跨度。未来开始、提前声称已结算、额外字段、不合法时间/版本仍走原严格拒绝，原文不替换。旧七日边界不是本服现在的周一边界，不能把它假当成已观察的新赛季，也不补旧周期历史奖励。

迁移将原始JSON字节保存在arena:season:<zone>:legacy:<start>，与新指针同事务。已有相同备份可复用，不同内容拒绝覆盖；当前指针或版本归档在计算期间变化也拒绝。任一部分SQL写入失败，原指针和备份一起回滚，重试可成功；提交后日志异常不把已保存迁移说成失败。

若当前周已有合法version1归档，优先原样恢复它的资格、已发奖和衰减标记。没有归档时，按现行fresh语义开始观察当前周：截止前恢复本周有日期的本人挑战记录/标记，并继续记录之后的真实挑战；不使用终身或周次数。截止后不编历史排名，已错过的衰减不追扣；在衰减前开始观察则会在23:59正常衰减一次。已结算旧窗口若与当前周重叠，不追加第二次排名奖励；更早旧周已结算不阻止本周实际资格。不据旧错位奖励设计补差或追偿，现行用户确认的资格与seasonreward表不变。

专项最终13项旧档测试与18项原赛季回归共31/0、0跳过、0.799秒，arena-legacy-focused-tests.log。覆盖迁移后真实记录/一次邮件、原始字节与有据资格、截止/衰减两边界、已有归档、备份与指针分别部分SQL回滚重试、坏档/未来/备份冲突、已付旧周期、写入竞争、日志失败及独立子进程同库重载。

完整3013/0、0跳过、70.664秒，arena-legacy-full-tests.log；相关擂台60/0、1.989秒，arena-legacy-related-tests.log。既有version1异常、战斗事务、截止冻结、邮件防重、权威缓存和部分衰减SQL回滚均继续通过。

原生复用已验证的arenaSeasonBrowserAcceptance，通过--arena-legacy固定19900/19901及arena-legacy-season独立目录，旧--arena-season仍用19830/19831。夹具写入经旧算法计算的浅格式后，两个角色各发起真实擂台战斗；验证截止排名只含他们、未挑战高分者无邮件、精确赛季附件、原邮件按钮领取和防重、全角色23:59衰减，真正停服同库冷恢复后继续核对。原文备份在正常与冷恢复末尾都逐字核对。测试时钟仅在隔离服务内调整并恢复，正式端口、库、时钟及备份不动，长期稳定性仍暂缓。

迁移原生正常4组/实际冷2组通过，页面和资源错误0，arena-legacy-native.log为NATIVE_OK。目录server/data/runtime-verification/arena-legacy-season/optimization-1793362827781，正常arena-season-browser-1793362828901、冷arena-season-browser-1793362850606。实看第一名邮件600元宝/5000名望、冷后第二名领取400/4000弹窗，实际两名资格、防重及所有三角色衰减均符合预期。

原--arena-season模式也重新正常3/实际冷1通过，arena-legacy-native-season-regression.log为NATIVE_OK，目录server/data/runtime-verification/arena-season-settlement/optimization-1793362927102，正常arena-season-browser-1793362928123、冷arena-season-browser-1793362949805。19830/19831与19900/19901已实际绑定探测释放，提交前协作者仍1567ab7。

发布：业务622e3b4、合并199d523；保留协作者来源署名。合并专项31/0、0.914秒，运行时代码与最终完整及原生验收一致；合并前fetch协作者仍1567ab7，发布后核对主线及工作分支远端引用。
