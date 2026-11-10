# 军团榜复用独立战力范围（2026-11-10）

状态：业务`fbbe07d`，相关、全量、原生及300定向容量验收通过，主线合并`d9d531a`，合并后336/0。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`18868a2`，持续目标active。

已复现健康成员查询type6：两人军团战力始终41044，但仅团长pending副本历史坏时整个军团被隐藏，修复后恢复，SQL不变。独立战力函数在坏历史时仍41044；证据`server/data/runtime-verification/continuous-20261110-guild-rank-leader-baseline.json`。现有军团算术/膜拜回归使用手写战力条目，不能证明真实World投影无关依赖。

新增`guildRankProjection.test.ts`使用实际World、真实角色/军团SQL、独立战力计算及健康查询者，补坏团长副本和禁止无关进度读取两项失败基线。`rank.ts`已复用已有fc范围，并将type6接入现有网络批处理；无需修改`rankQueryBatch.ts`。保留真实成员、区域、团长、排序、自身军团、分页、战力来源拒绝与膜拜经济契约，不引入跨请求战力缓存。

验证将补实际来源成长/成员变化、离线及失败保存恢复、混合战力/军团请求批次；定向300角色负载使用合成合法军团关系并校验真实回包、SQL成员和冷榜，原生用实际军团排行榜按钮核团长/总战力/人数与冷恢复，同时保留既有排名/快速作战/成长验收。通过全量、原生、负载和集成复验后才同步主线。

改前`node --test --test-reporter=tap tests/guildRankProjection.test.ts`，0/2（482.423ms），均失败于总数0对预期1；日志`server/data/runtime-verification/continuous-20261110-guild-rank-baseline.log`。查询者本身健康，团长和查询者为不同真实角色，避免把查询者自身命令前置校验与榜单依赖混为一谈。

工具支持`--rank-type 6`（限定cultivated）：每十个合成角色建立一组合法SQL军团关系，核真实回包的团长、人数、名称、自身信息；保存后核角色guild_id、区域、团长及members一致，用无写接口的SQL适配器和原战力函数独立核总战力，再用于冷查询逐组/逐角色精确对照。默认其他选项不变，不声称合成成员通过游戏创建/加入。

首轮工具探测使用错误职位魔法数（1/3），不作为业务容量基线：`run-1794286931453`有超时但未完成有效阶段，不据此计算业务失败或性能收益。随后统一使用实际`GUILD_POST`/`postToClient`，同时构造和核角色guild_id/name/job、成员rid/post及团长身份。角色显示职位及成员内部职位损坏均有拒绝回归。

校准后工具文件专项6/0（1034.9905ms），双角色3秒`run-1794287536618` passed=true、2场战斗、SQL完整性ok、成员核2、冷登录/冷榜各2，SQL只读战力oracle1432321精确一致。正式300改前基线在`1fe05c5`启动，执行期间保持运行时及负载来源不变。

扩大真实World回归改前4/7通过、3项失败（758.9374ms）：坏团长副本、禁止无关读取及混合战力/军团未共享同批读取；当前成员/区域及跨页自身身份、必要坏英雄拒绝/合法修复、即时成长/失败保存/成功释放、离线30秒SQL刷新原契约通过。日志`continuous-20261110-guild-rank-expanded-baseline.log`。

正式改前`1fe05c5`：`node tools/mixedCapacityBench.mjs --levels 300 --seconds 30 --profile --fixture cultivated --rank-type 6`，`run-1794287550958`于05:12:30–05:17:11 UTC完成退出，304失败（含HTTP整体期限及R15001超时），0服务端错误，无有效阶段/落盘和冷恢复，不计算性能收益。来源在执行期间保持不变。

改后相关命令`node --test --test-reporter=tap tests/guildRankProjection.test.ts tests/rank*.test.ts tests/yanshanRanking.test.ts tests/quickActivity*.test.ts tests/previewPlayer.test.ts tests/fightCapacityProjection.test.ts tests/capacity*.test.ts`：336/0（2951.5803ms），日志`continuous-20261110-guild-related.log`。运行时仅`server/src/game/modules/rank.ts`三处行级变化。

全量`node --test --test-reporter=tap tests/*.test.ts`：13698/0、0跳过（138818.1529ms），日志`continuous-20261110-guild-full.log`。原生使用既有`node tools/runOptimizationAcceptance.cjs --rank`独立19510/19511新库验收。

原生首轮`optimization-1794288014988`因新增脚本将军团ID的BigInt与Number直接比较而失败；统一转为Number后重跑，不修改业务应对工具错误。`optimization-1794288054352`暖10项/真实停服同库冷8项均passed=true，浏览器、协议分发及资源错误全0。已实际查看暖升级和冷军团截图：两人/容量20、团长为榜首角色、本人与军团均名次1，总战力40816→42365，增量1549与实际20004武将40→41级战力增量相同，冷后42365；外区军团不入榜。保留主线30/12、炎山1/6星与0/3星、战力头像和速战实际免费/免费/50元宝、榜首2次/本人1次的原生回归。日志`continuous-20261110-guild-native-v2.log`，暖/冷报告`rank-query-browser-1794288055195`/`rank-query-browser-1794288086289`。

同参数300改后（来源提交`64c44a1`）`run-1794288140264`：05:22:20–05:28:22 UTC，passed=true，9994混合命令、900真实战斗、900军团榜查询，0请求失败、0服务端错误；SQL完整性ok，300份角色/成员职位与区域关系、30个军团、88英雄/6上阵/1000历史及900战报均保持。实际停服同库冷登录300、逐角色type6冷榜300均通过，所有榜内及自身总战力/名次与无写接口SQL oracle精确一致（首团7130241，次团7043990）。同一985项来源清单逐一重算与改后报告相符，漂移0；正式前后仅`src/game/modules/rank.ts`变化，工具/配置/协议/数据未变。日志`continuous-20261110-guild-capacity-after.log`，比较`continuous-20261110-guild-capacity-comparison.json`。

短测观测：混合事件循环p99 407.90ms、RSS峰值874.66MiB，首轮300登录162709.89ms。改前没有有效混合阶段，故不计算延迟/内存收益，也不宣称长期容量达标。登录CPU采样仍显示称号资格投影、SQL读取及复制开销，保留为后续测量对象，不混入本次军团榜修复。

集成：工作分支已fetch并合入origin/main（无新变化），主线`d9d531a`与验收分支运行时树均`e979be79813568ca48e6001bd71eb9578d7a6fca`；相同相关命令复验336/0（3094.1834ms），日志`continuous-20261110-guild-postmerge.log`。流水更新后推送并核远端引用。下一步先核守卫荆州type5仍走完整投影时的无关坏源依赖，建立实际协议证据后决定改动；本批不引入跨请求战力缓存。
