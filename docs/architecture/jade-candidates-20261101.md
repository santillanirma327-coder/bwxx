# 玉石已穿戴候选查询（2026-11-01）

基线main 30b4eff，分支codex/jade-candidates-20261101，来源协作者ac98e01（dsh-migrate）。S20053实际请求只有hero_id，原客户端HeroCtrl.send20053也只发这一字段；主线却读不存在的pos，得到0后按第0孔查询，真实列表一直为空。客户端on20053本身按本地silkTarPos筛选，服务端应返回其他自有武将的所有孔位。现按协作者思路枚举配置的8孔，保留武将归属、孔位、名称、玉石与星级/提炼/阶词条，原客户端自行筛选。

适配时补齐只读边界：samePosEntries→entryAtPos→equipList会给缺字段旧档补jade_list，getHeroes也可能创建默认模块；现在在previewPlayer的脱离缓存视图中执行，不在真实Player上创建或修复。坏根、非数组heroes及空条目安全返回/过滤；正常值使用当前缓存优先，冷Player读取实际SQL，不加跨请求缓存。候选词条只投影可编码的正int16类型及int32目标/值，缺省显示字段在投影补齐，原坏词条保持。其他穿戴、脱下、交换及培养写路径未在本批改动，没有把查询验证表述成这些写操作的事务验收。

协作者原3项用例按实际JadeModule适配，不再装配全部模块后吞注册异常；使用真实配置玉石及匹配孔位。新增只读缺省、缺jade_list、坏词条、4种坏武将结构、冷Player/当前pending视图，共11项。初始5项基线3失败；追加投影异常基线11项5失败。最终另将30b4eff原jade.ts复制到忽略的runtime-verification/jade-candidates-valid-baseline，重写相对导入为实际源码URL，并用当前已校验配置的同一11项夹具运行，2通过/9失败、0跳过，jade-candidates-valid-baseline.log；没有更改正式源文件或旧审查worktree。修复后11项全过。

最终完整3166/0、0跳过、77.214秒，jade-candidates-release-full-tests.log；相关玉石、英雄链接及武将投影41/0、0.796秒，jade-candidates-focused-tests.log。最终配置夹具还逐项断言item_data.group=25且type等于对应孔位，避免错ID的测试掩盖真实显示问题。本批没有性能基准或吞吐收益声明。

新增--jade-candidates，严格19980/19981与jade-candidates隔离目录，独立jadeCandidatesBrowserAcceptance.cjs；原客户端实际opGhYs入口、已穿戴页调用原生clickTab，发真实hero_id-only请求，未注入候选行。协议同时返回4项（孔1两名、孔3一名、孔8一名），实际界面依次筛为2/1/1，第2孔空态；当前武将自身的玉石不进入列表。每次查询前后逐字核对完整hero SQL，原坏70000类型词条与另一武将缺jade_list一直保持；真IPC停服、同库重启后全部重复通过。查询没有领取或交换装备。

首次原生第8孔等待超时：本批夹具误用不存在的4000803，且生命玉石ID并非直觉的400010x。已对照实际配置改为生命4000203/4000204/4000205、玄武4000811，未因夹具错误改服务端规则。该失败目录optimization-1793526243289不计通过；最终正常2/实际冷2通过，页面/资源/原生分发错误均0，jade-candidates-native.log输出NATIVE_OK。目录jade-candidates/optimization-1793526340574，正常jade-candidates-browser-1793526341597、冷jade-candidates-browser-1793526352697；证据根server/data/runtime-verification。已实看正常第1孔两名生命玉石候选及星级、冷第8孔玄武玉石与真实所属武将，19980/19981均经实际绑定确认释放。

提交前fetch协作者仍ac98e01，保留来源署名。其新增kfWarlords跨服测试引用尚未合入玩法，本批未将测试与未审实现整包迁入。下一批继续玉石穿脱/交换的保存、拒绝和回滚审查，以及原计划剩余活动/跨服增量。正式端口、库、时钟和已有备份不动，长时间稳定性继续暂缓。

发布：业务9f10b43、合并18d4343，业务提交保留Co-authored-by: dsh-migrate <dsh-migrate@localhost>，工作分支已推送。合并相关41/0、1.058秒，jade-candidates-merged-tests.log，提交和合并前fetch仍ac98e01。入口与持续计划更新后发布main并核实引用。
