2026-11-02 洛阳商队type19尚未接入礼包发货的16个商品已明确拒绝，修复空发货却累计充值/VIP并回成功；原普通充值保持。业务e8fa48a、合并a873a57，相关及合并133/0、完整3866/0、原生正常3/真正停服同库重启3通过；候选另用10份SQLite复现8项问题，保持未注册，见[商队购买边界验收](docs/architecture/luoyang-unavailable-20261102.md)。接续其余未接入商品和活动/跨服候选购买链，协作者仍ac98e01。

2026-11-02 七日目标309xx候选已完成14份隔离SQLite审查：11项问题现象、2项正确行为、3项规则/配置观察；确认错误塔源可领奖、真实战将十连不计数和三类成功早于保存。相关54/0，运行时未变，完整3831/0沿用已验主线；候选未注册，见[七日目标候选审查](docs/reverse/seven-goal-candidate-audit-20261102.md)。接续洛阳商队19074/type19及其余活动/跨服候选，协作者仍ac98e01。

2026-11-02 在线计时已增加Repo写入守卫，后台/退出/附带事务保护坏SQL与pending，失败断线清锚点，修复重登不计离线秒数。业务bb3de45、合并95b6eda，相关及合并132/0、完整3831/0、原生功能正常5/真正停服同库重启1通过，见[在线计时保存验收](docs/architecture/online-gift-background-20261102.md)。原六组覆盖降为0，合法进度与metadata保持；接续活动/跨服候选及主线明确缺口，协作者仍ac98e01。

2026-11-02 自选礼包17037已独立保护背包/钱包持久SQL与pending，坏记录拒绝不覆盖，合法进度与metadata保持。业务924141f、合并b5380c8，相关及合并79/0、完整3796/0、原生正常6/真正停服同库重启1通过，见[自选礼包持久边界验收](docs/architecture/gift-selection-state-20261102.md)。接续在线计时后台保存保护，六组隔离SQLite已复现查询保护后仍被后台保存覆盖；协作者仍ac98e01。

2026-11-02 VIP查询/领奖/激活已独立保护持久领取记录与实际任务进度源，坏档面板明确显示0/4而非省略成已领；原只读、原子保存及合法晋升保持。业务40a8416、合并d67ca45，完整3742/0、相关及合并160/0、原生正常4/实际冷3通过，见[VIP持久边界验收](docs/architecture/vip-durable-state-20261102.md)。持续目标active，接续协作者候选及主线明确缺口。

2026-11-02 特权71..75已按原客户端付费type7正确发货，拒绝伪造31002免费领取；101/102元宝购买原子保存，31001只读，补齐游戏时钟/等级/期限校验。业务4f9b103、合并797c5ea，完整3714/0、相关及合并395/0、原生正常6/实际冷5通过，见[特权购买验收](docs/architecture/privilege-settlement-20261102.md)。持续目标active，接续VIP持久坏记录保护及协作者增量。

2026-11-02 充值12301概况/自动推送已只读，12302拒绝回滚默认/跨日修复及无关pending；登录和成功结算继续原子重置，直接首充奖保护经济依赖坏SQL。业务01c6a84、合并2a5a8f8，完整3687/0、相关及合并349/0、原生正常9/实际冷9通过，见[充值边界验收](docs/architecture/recharge-state-boundaries-20261102.md)。持续目标active，接续VIP/特权其余入口及协作者增量。

2026-11-02 福利请求和共享商品验证已独立检查wallet/bag/recharge的持久SQL及pending，坏依赖不再被正常缓存遮蔽；保护负余额、坏领取列表和重复/碰撞道具编号，保留合法pending与metadata。业务0e2140b、合并379b203，完整3664/0、相关及合并303/0、原生正常8/实际冷8通过，见[福利依赖验收](docs/architecture/welfare-dependency-state-20261102.md)。持续目标active，接续充值日重置与直接领奖边界。

2026-11-02 福利七查询和自动推送已用独立预览，不建默认档、不改真实领取记录、不保存无关pending；登录仍持久绑定无日期旧周期，原经济规则保持。业务13b877c、合并da11ecf，完整3574/0、相关及合并213/0、原生正常5/实际冷5通过，见[福利查询验收](docs/architecture/welfare-query-boundaries-20261102.md)。持续目标active，接续依赖钱包/背包/充值坏档边界。

2026-11-02 福利七查询/九写入及实际充值已独立校验持久SQL与pending，坏JSON/null/数组及坏领取字段不再被正常缓存覆盖；保留旧缺字段、毫秒月卡到期和合法pending。业务9b8f0e6、合并4704e03，完整3556/0、相关及合并195/0、原生正常4/实际冷4通过，见[福利坏档验收](docs/architecture/welfare-durable-state-20261102.md)。Codex持续目标active，接续查询默认建档及依赖坏档边界。

2026-11-02 福利九类拒绝请求已回滚本次默认/跨期修复，保留无关pending且只发原拒绝内容；原签到、额外签到和月卡领奖成功链路保持。业务48f7c12、合并d35b99c，完整3496/0、相关及合并135/0、原生正常2/实际冷2通过，见[福利拒绝验收](docs/architecture/welfare-rejection-boundaries-20261102.md)。Codex持续目标active，用户叫停前继续福利坏SQL保护和查询边界。

2026-11-02 礼包抢购已按原客户端开服档、等级及精确SKU发货，修复同价串货和跨天数奖励错配；补齐19026查询、19027次数推送、北京时间周限购、旧次数保留及坏档保护。完整3477/0、相关及合并116/0，原客户端正常6项/实际同库重启5项通过；业务478ae22、合并fc77c64，见[礼包抢购验收](docs/architecture/snapup-sku-identity-20261102.md)。接续未合入活动/跨服候选与主线经济边界审查。

#2026-11-02 锦囊预设129xx已保护SQL坏记录及合法待保存缓存，查询不建档，补齐旧缺列表/背包和拆堆编号边界，发布投影不写无关默认模块。完整3401/0、相关321/0、合并341/0、原生正常9/实际冷4通过；业务93fe443、合并a150a2a，见[预设边界验收](docs/architecture/jinnang-scheme-boundaries-20261102.md)。协作者仍ac98e01；接续未合入活动/跨服候选，用户叫停前持续推进。

2026-11-02 通用活动deseno候选已用八份隔离SQLite复现七项问题，实际主线派遣未被计数、皇陵/礼包冷读取丢进度、查询/拒绝建档及兑换/累充成功早于保存；同时核实协作者已正确排除已有速战协议。审查4a4c64f、合并fdabd4e，见[候选审查](docs/reverse/deseno-candidate-audit-20261102.md)。未注册玩法，运行时仍完整3448项已验版本。接续现有礼包抢购SKU身份和实际发货核对，用户叫停前继续。

2026-11-02 游历拒绝请求已回滚本次默认/每日修复，不再提交无关pending；五协议及登录上限校正保护坏持久记录，合法首次生成和经济规则保持。完整3448/0、相关140/0、原生正常7/实际冷4通过；业务5a2d7ac、合并d5da75a，见[游历边界验收](docs/architecture/travel-state-boundaries-20261102.md)。接续通用活动候选真实计数源、冷读取和充值/奖励事务审查，用户叫停前继续。

2026-11-02 蜀道候选已用七份隔离SQLite复现八项问题：查询建档/未标脏、心愿/购买/挖宝先成功后保存、坏JSON覆盖、跨周显示与进度分离及位置语义。审查a6e831d、合并ccda912，见[候选审查](docs/reverse/shudao-candidate-audit-20261102.md)。未注册玩法，主线运行时代码仍为完整3401项已验版本。接续游历拒绝操作是否提交无关pending、坏记录与奖励边界审查，用户叫停前继续。

 霸王雄心 BWXX Unified

2026-11-01 锦囊20033/20036/20038查询已只读，拒绝不留默认档，写入保护坏持久记录，穿脱保留完整metadata与安全拆堆编号，快照失败随事务回滚。完整3355/0、相关及合并275/0、原生正常6/实际冷4通过；业务dc38fa2、合并f73509e，见[锦囊边界验收](docs/architecture/jinnang-boundaries-20261101.md)。继续预设129xx的持久坏记录/缓存遮蔽审查；跨服候选保持隔离，用户叫停前持续推进。

2026-11-01 玉石六种培养已原子保存，补齐20..29词条，修复失败扣元宝、重复材料刷经验与提交前通知；保护坏档、成本配置和实例返还。完整3251/0、相关及合并121/0，原生培养正常5/实际冷2、穿脱3/2及活动5/5通过；业务3d0bc44、合并899b676，见[玉石培养验收](docs/architecture/jade-cultivation-atomic-20261101.md)。协作者仍ac98e01，接续未合入活动/跨服候选审查，用户叫停前持续推进。

2026-10-30 军团改名费用、全体成员团名列、军团记录和动态已同事务，公告与动态也原子保存，失败不回成功；在线/离线及保留玩家均同步，保留面板现行200元宝费用。完整2918/0、原生正常1/实际冷3，业务04222a4、合并69daa27，见[改名与公告验收](docs/architecture/guild-admin-atomic-20261030.md)。接着修正已核实的职位显示、18008编码和原生18021转让链路。

2026-10-30 军团活跃沿用现行最高档奖励规则，面板已与实际奖励、个人已领状态和0..50配置等级一致，满级不再查询不存在行，查询不重置共享存档。完整2908/0、原生正常4/实际冷4，合并相关90/0；业务30f11bc、合并72513dc，见[活跃显示与领取验收](docs/architecture/guild-active-contract-20261030.md)。继续军团改名/公告等保存回滚和祭祀缺失链路审查。

2026-10-29 擂台赛季排名奖按用户明确的本季主动挑战资格结算：周日21:00锁定排名、23:59积分70%且最低1000，邮件与标记同事务、跨重启防重。完整2898/0，原生正常3/实际冷1及周宝箱回归正常2/冷2通过；业务e54f448、合并c963ab3，见[赛季结算验收](docs/architecture/arena-season-settlement-20261029.md)。公共实时榜仍展示全部已进入角色；继续军团活跃等级合约与祭祀成员/宝箱修复。

2026-10-29 祭祀扣费、贡献、角色列及共享进度已同事务，今日状态补齐持久化，查询/拒绝不建档。完整2880/0、原生正常3/实际冷3通过，业务67feb07、合并c00ca20，见[祭祀验收](docs/architecture/guild-fete-durability-20261029.md)；成员归属/宝箱链路另待修，旧捐献记录已注明过期。用户已明确赛季排名奖仅本赛季实际发起挑战者有资格，接着实现结算与防重。

2026-10-29 军团技能两种升级入口和重置均改为原子结算，拒绝不扣半笔费用、存盘失败可完整重试；已用重置次数持久化。完整2872/0、原生正常2/实际冷2通过，业务e391cd1、合并0c8d8b9。见[技能事务验收](docs/architecture/guild-skills-atomic-20261029.md)。原轮流升级与累计退款规则保留，继续祭祀存档及宝箱协议审查。

2026-10-29 军团活跃进度与成员领奖标记已补齐数据库写入/加载，奖励和标记同事务，部分写入失败可回滚后重试。完整2863/0、合并相关66/0，原客户端协议正常2/实际冷2通过；业务2fdfdc6、合并d41d6f3。见[本批验收](docs/architecture/guild-active-reward-20261029.md)。截图另查出原有等级/按钮合约错位，尚未声称原生按钮修复；继续核对及处理其余军团存档遗漏。

2026-10-29 升星/魔将/征将候选审查已完成首轮行为复现：真实SQLite下三者均先回领奖成功、后续保存失败则冷读无领取标记；另有查询建档及依赖暖缓存的进度问题。审查14e6b31、合并50a0a0b，未在主线开放这些玩法，运行时仍是完整2856项已验版本。见[候选事务审查](docs/reverse/activity-candidates-transaction-audit-20261029.md)，继续处理主线明确的奖励事务问题。

2026-10-29 验收工具配置已整理：十个选项及默认入口的端口、脚本、目录、环境和冷入口统一维护，12组选路与旧实现一致、4组非法参数仍拒绝，实际--cycles正常2/冷2通过。业务0c3e941、合并8375f31；运行时无变化，完整测试沿用2856项。见[工具验收](docs/architecture/acceptance-suite-config-20261029.md)，继续审查其余协作者增量。

2026-10-29 征收旧额度校验已验：损坏次数/时间不能绕过免费或付费额度，查询返回可编码0额度，拒绝不改档或提交pending。完整2856/0、合并相关27/0、原生正常4/实际冷4通过；业务2f4f677、合并f502e48。见[本批验收](docs/architecture/tax-state-validation-20261029.md)。协作者征收活动仍缺有效首周锚点及排行闭环，未直接开放，继续其余审查。

2026-10-29 擂台对手发现已统一使用在线/退出保存失败时保留的权威玩家，避免按旧SQL积分错选或漏选；不替未参与角色创建擂台存档。完整2854/0、合并相关29/0、原生正常2/实际冷2通过；业务172c2cd、合并7c0b874。见[读取修复验收](docs/architecture/arena-authoritative-opponents-20261029.md)。赛季发奖资格选项待答，其他协作者增量审查继续。

2026-10-29 擂台周宝箱已验：本周挑战、重置和倒计时共用北京时间周一窗口，旧档已领保留，坏次数不能绕过领奖。完整2852/0、合并相关27/0，原客户端正常2项/实际冷恢复2项通过；业务1541743、合并87f9cd6。见[周宝箱验收](docs/architecture/arena-week-migration-20261029.md)。继续审查赛季排名与积分结算；候选发奖时间、参赛资格及奖励表存在问题，尚未直接合入。

2026-10-29 挂机VIP与活动周期已验：VIP13按配置34小时/2倍结算；活动展示窗口固定UTC+8，周末起止一致，永久已领记录保留。完整2840/0、合并相关97/0，原客户端正常2项/实际同库冷恢复2项通过；业务f58cf95、合并3d51c2e。见[本批验收](docs/architecture/cycles-and-rewards-audit-20261029.md)。按[持续计划](docs/architecture/continuous-development-20261029.md)继续修擂台周周期及旧已领迁移，自动排名发奖候选仍待修正，长时间稳定性暂缓。

2026-10-29协作修复审查：保留原作者引入英雄容量/招募、矿场旧档及集市修复，补齐每次扩位5格、坏矿位回滚和战马碎片误入武将货源的边界。完整2825项、旧档原客户端及实际重启通过。详见[协作者修复验收](docs/architecture/collaborator-fixes-audit-20261029.md)，接着按[持续计划](docs/architecture/continuous-development-20261029.md)审查挂机、擂台及周期；同URL客户端补丁尚不支持一年强缓存。

2026-10-29职责整理：九个大型模块的存档、规则、英雄投影及战斗单位构建已提取到11个服务文件，旧接口兼容；完整2798项和模块/普通塔称号/竞技场三组原客户端及实际同库重启通过。详见[本批验收](docs/architecture/module-responsibilities-20261029.md)。按[持续开发计划](docs/architecture/continuous-development-20261029.md)继续审查协作者增量，长时间稳定性仍暂缓。

2026-10-29最新：新增默认 **5分钟无真实操作自动下线**，心跳/自动轮询不续期，退出保存进度；100高养成批量登录从22.74秒降到15.40–15.50秒。可选签名登录票据、管理员GM授权与模拟充值关闭模式已实现，本地账号登录兼容保留。完整 **2798项通过**，自动下线/称号/排行/权限四组原客户端及实际重启均通过；长时间稳定性按用户要求暂缓。配置、验收及部署重启生效说明见[无操作下线与登录保护](docs/architecture/idle-login-access-20261029.md)。以下数量和性能是各历史批次记录。

2026-10-29本轮排行与容量优化已完成验收：称号精简投影、同轮只读请求合并和排行快照分层已完成，完整 **2771项通过**，原生称号/排行榜及实际重启通过。**300个高养成角色持续120秒，0失败，排行p95约1.01秒、心跳p95约0.32秒，300角色存档/3600战报/同库冷恢复全过。** 本机验收范围、批量登录耗时及后续上线边界见[优化阶段验收](docs/architecture/optimization-completion-20261029.md)。下方较早性能记录中的失败或未验收结论仅对应当时源码。

2026-10-29已接续代码优化：本批[战力与擂台按榜读取](docs/architecture/rank-score-projection.md)减少竞技场登录、战力榜和擂台榜的无关全服计算。两轮50/100高养成短测与100角色实际重启恢复通过，100人排行p95从基线11.97秒降至3.36–3.99秒；完整2757项、原生竞技场及排行榜正常/真实重启验收均通过，数百人流畅容量仍待验收。

此前[阶段交接](docs/architecture/optimization-handoff-20261029.md)保留已发布成果、撤回候选与剩余四项工作；本次用户已在新对话要求继续开发，旧暂停仅适用于上一轮。

HTTP 静态资源服务已改为异步文件检查和流式传输，并支持有界 gzip 缓存；SQL、启动缓存、客户端依赖下载、网络接收缓冲也已优化。真实性能数据见[性能审查](docs/reverse/http-static-performance.md)，服务端权威边界见[架构审查](docs/architecture/server-authoritative.md)。旧代码和存档已备份到仓库外。

高养成容量补测发现明确瓶颈：88武将/六人阵容/1000历史记录，100在线排行p95约19.7秒，300在线出现请求超时，尚不具备流畅运行结论。工具、失败证据及后续方向见[高养成负载](docs/architecture/cultivated-capacity-validation.md)。

已针对大存档加入[关卡预览复制优化](docs/architecture/dungeon-preview-copy.md)：保持查询深隔离和即时状态，20/50高养成短测及50角色同库冷恢复通过；50人排行p95从3.29秒降至2.99秒，但CPU、内存上升且仍有约3秒阻塞，不能外推为300人容量达标。

随后将同一兼容复制路径扩展到[英雄预览存档](docs/architecture/hero-preview-copy.md)，50/100高养成短测及100角色冷恢复通过。100人排行p95从14.04秒降至12.22秒，但最大阻塞上升至12.96秒，50人部分指标退化；吞吐改善不等于已适合该强度的持续运行。

最新[单次龙脉阵容复用](docs/architecture/dragon-projection-reuse.md)把六人战力的重复阵容扫描合为一次，驻留装备共享沿用本次视图。100高养成排行p95进一步降至10.25秒、最大阻塞5.68秒，存档与实际冷恢复通过；仍未达到流畅容量，50人内存峰值也有上升。

2026-10-29 龙脉批次历史回归：完整 **2739 项通过、0 失败、0 跳过**。性能与[网关资源边界](docs/architecture/gateway-resource-boundaries.md)批次已发布；新增[50/100/300真实角色混合负载验证](docs/architecture/mixed-capacity-validation.md)，已减少挂机章节重复扫描，300人短测与同库重启通过，但重负载仍有数秒尾延迟，已进一步减少[单次战力投影重复工作](docs/architecture/fight-capacity-projection.md)，并减少[排行快照重建与无值克隆](docs/architecture/rank-snapshot-work.md)，新增[空称号与空神兵扫描优化](docs/architecture/empty-attribute-projections.md)，随后补充[排行模块批读](docs/architecture/rank-module-batch.md)，缺失模块14次单读合为1批读；300人CPU略降但排行p95为3.72秒、内存峰值上升；再经[预览主表复制优化](docs/architecture/preview-row-copy.md)，本轮排行p95为3.56秒，仍有数秒阻塞，不能称容量达标；[两分钟阶段验证](docs/architecture/sustained-capacity-validation.md)也已完成300人存档与冷恢复核对。另补齐[预览对象写入入口隔离](docs/architecture/preview-write-boundaries.md)，防止只读查询误写真实角色。按“服务端权威、客户端提交操作和展示结果、数百人以内单体部署”的方向持续开发；备份与恢复见[交付说明](docs/仓库整理与交付.md)，最新状态以[项目流水](docs/项目评估与实施计划.md)顶部为准。

以下为此前各批次的历史验证记录，测试数量对应当时版本：

挂机阶段横幅奖励已接通真实14109：先通关、奖金与普通奖励分开、旧档已发奖金自动跳过，失败回滚且不会重领。完整2635项和真实战斗/原按钮/同库冷恢复通过，见[阶段奖励审查](docs/reverse/hangup-stage-award-audit.md)。

协作者首批四模块已独立审查合入：朔月观星原子抽奖/兑换、真实六款128元皮肤充值和膜拜只读已验；半周年规则尚未设计，入口保持关闭。完整2615项及原生/真实冷恢复通过，见[集成审查记录](docs/reverse/dsh-incoming-modules-audit.md)。

征收奖励超出余额或弹窗协议范围时会先拒绝，保留元宝和次数；免费、付费精确满额仍可成功，完整2591项及原生/冷恢复通过，见[征收边界记录](docs/reverse/tax-balance-boundary.md)。

征收查询及失败操作已隔离默认存档，首次事务失败可完整回滚，原免费/付费与VIP加成照常；完整2581项及同库真实冷恢复通过，见[征收只读记录](docs/reverse/tax-query-isolation.md)。

VIP“新”标签已在原富文本完成布局后定位，翻页和冷登录不再遮住百分比；全部13档双向检查及完整2573项通过，见[标签布局记录](docs/reverse/vip-new-badge-layout.md)。

基于 1.01.92 原生 H5 客户端的本地兼容服务端，使用 TypeScript、Node.js 内置 SQLite 和 WebSocket。长期目标是优先补齐 8827 已有内容并逐步达到相近可玩性；当前仍在修复和验证，不能视为全游戏完成。

VIP面板查询已隔离默认模块和旧镜像写入，真实冷进度正确读取，原领奖升级保持原子保存；完整2565项及原生/冷重启通过，见[VIP只读记录](docs/reverse/vip-info-isolation.md)。
VIP自动升级后的宣传图、官职和文字已同步刷新，手动翻页及同级重拉保留一致档位；完整2556项及原生/冷重启通过，见[VIP预览记录](docs/reverse/vip-preview-refresh.md)。
VIP属性已统一使用真实等级，进入面板、战力与战斗；任务升级原子保存，已领进度与原激活入口已修复。完整2536项及真实按钮/战斗/冷重启通过，见[VIP属性记录](docs/reverse/vip-attributes.md)。
称号属性已统一进入英雄面板、总战力和真实战斗，未穿戴称号自然到期也会自动刷新本人及好友战力；完整2515项及真实战斗/冷重启验收通过，见[称号属性记录](docs/reverse/title-attributes.md)。
榜单称号已按真实战力、擂台和普通斩将榜结算，唯一称号随榜首原子转移，旧界面行同步撤回；完整2503项及真实战斗/重启验收通过，见[称号结算记录](docs/reverse/rank-title-settlement.md)。
私聊10402已校验真实同区目标与双方持久黑名单，离线/自聊不再写入伪成功消息；双原生收发、屏蔽解除与冷登录见[私聊边界记录](docs/reverse/private-chat-boundaries.md)。
首次陌生人来信也会生成可直接回复的原生联系人，并显示真实头像；只读外观与原生验收见[陌生私聊记录](docs/reverse/private-inbox.md)。
公共聊天也带真实头像、军团、城市和统一VIP；实时消息、冷历史与持久分享保留发布时资料，见[公共聊天资料验收](docs/reverse/public-chat-profile.md)。
玩家详情“切磋”已接入双方真实主阵容、PvP与神器战斗、原生胜负/统计和持久录像；双端冷查询统计名称已修复，完整2242项通过，见[切磋验收](docs/reverse/player-duel.md)。
切磋录像分享也已验证发起者、真实战报与双方姓名，事务保存后才广播；原生分享消息/头像可重启恢复，军团隔离和冷却可落盘，完整2256项通过，见[分享真实性与冷历史](docs/reverse/duel-share.md)。
好友列表/搜索/推荐已统一真实头像、城市和即时阵容战力，六种查询不再提前保存本人或弄脏对手；上海跨日规则仍原子保存，完整2267项通过，见[好友资料与只读验收](docs/reverse/friend-profile-readonly.md)。
排行榜查询已隔离真实玩家与缓存，在线成长立即更新战力；缺省模型不再中断原生战力榜列表，完整2292项、合并相关95项通过，正常与实际重启冷登录见[排行榜验收](docs/reverse/rank-query-readonly.md)。
排行榜膜拜已保护首次失败回滚和声望协议上限；实际鼠标领取、奖励/红点、两榜独立拒重及满额冷恢复已验，完整2296项通过，见[膜拜边界验收](docs/reverse/rank-worship-native.md)。
征战、守卫荆州、过关斩将、军团和竞技场详情也已保护缺模型配置；十种榜正常/实际重启各十项、完整2336项通过，见[榜详情验收](docs/reverse/rank-detail-figures.md)。
征战榜本人页脚已恢复真实进度，非榜首及分页/冷登录保持本人数据；完整2339项通过，见[本人进度验收](docs/reverse/rank-self-progress.md)。
五种排行榜详情重拉已改为替换旧行，空页清行且最新队列优先；完整2375项、原生正常/实际重启各六项通过，见[列表刷新验收](docs/reverse/rank-refresh.md)。
好友点领取已保护整批uint32上限与失败回滚，精确满额可领取、溢出保留礼物；完整2379项及正常/实际重启原生验收见[好友点边界](docs/reverse/friend-points-boundary.md)。
酒馆招募也已保护积分/经验协议上限和首次失败无默认模块残留；原生友情单抽/十连自然翻牌、扣费与冷恢复通过，完整2385项，见[招募边界](docs/reverse/recruit-balance-boundary.md)。
酒馆信息查询已隔离默认模块，首次1000兑换门槛可原子初始化/重试，后续刷新不保存或花费；完整2388项、原生正常/实际重启各两项通过，见[信息查询验收](docs/reverse/recruit-info-isolation.md)。
好友离线时长已改从真实断线时刻计算，写入失败可按原时刻重试，旧连接不能覆盖新会话；完整2395项和双客户端/重启冷恢复见[离线时间验收](docs/reverse/logout-presence-time.md)。
已打开的好友列表也能自动更新真实上下线；顶号不闪离线，双向同区/屏蔽隔离和异常发送已保护，完整2401项及正常/冷原生验收见[主动刷新](docs/reverse/friend-presence-push.md)。

命名和改名已改成姓名/性别/费用/次数同事务落盘，女性0正确保留，重复提交不再扣费；完整2415项、合并191项及原生正常/实际重启通过，见[改名原子存档](docs/reverse/role-rename-atomic.md)。

好友成功改名后，已打开原生好友列表也能立即显示新名与真实女性0；失败/重复不多推，完整2421项和双端/冷恢复见[好友资料刷新](docs/reverse/friend-rename-refresh.md)。

头像、头像框和展示形象更换现会在成功前原子落盘，失败可重试，好友即时看到新外观；原形象页无配置时也不再崩溃。完整2436项及原生正常/冷恢复见[外观存档](docs/reverse/look-wear-atomic.md)。

## 仓库与开发入口

当前限时称号、头像框和气泡到期后，资料/好友/新聊天立即使用默认外观，在线心跳会原子保存并主动同步；旧消息和持久分享保留发布快照。完整2481项通过，自然到期与实际重启见[到期同步验收](docs/reverse/look-expiry-sync.md)。

头像框清单也已恢复真实拥有与原生灰态，充值资格自动解锁先保存，活动框不能经更换请求免费获得；完整2468项通过，见[拥有清单验收](docs/reverse/frame-info-ownership.md)。

聊天气泡更换12253已恢复真实已有气泡穿戴，重复操作不续期，限时清单使用绝对到期时间；完整2460项通过，原生倒计时、重启与双端实际聊天贴图见[气泡验收](docs/reverse/bubble-native-wear.md)。

原生称号“穿戴”按钮12213已改为只使用已有有效称号，重复穿戴不续期，未拥有条目不再伪解锁；完整2451项通过，见[称号原生验收](docs/reverse/title-native-wear.md)。

原生头像框“更换”按钮12223也已恢复实际穿戴、成功前存档与好友即时刷新；完整2440项通过，真实鼠标与同库重启见[头像框按钮验收](docs/reverse/look-frame-native.md)。

- 主仓库：<https://gitee.com/zhang99034/bwxx.git>，集成分支 `main`，开发使用独立工作分支。
- 工作目录：任意可写目录。本文路径相对仓库根目录，服务与测试命令在 server 目录执行。
- 当前工作状态和唯一实施流水：[docs/项目评估与实施计划.md](docs/项目评估与实施计划.md)，先读顶部最新记录。
- 新对话直接复制：[docs/继续开发提示词.md](docs/继续开发提示词.md)。
- 开发、验证、工具与隔离规则：[docs/开发与验证.md](docs/开发与验证.md)。
- 多人和多套 AI 的分支、文件边界与合并规则：[docs/协作规范.md](docs/协作规范.md)。
- 清理范围、可恢复备份和交付验证：[docs/仓库整理与交付.md](docs/仓库整理与交付.md)。

main已接入兵符基础生命周期：合成、穿戴/转移、魂玉镶嵌/升级/抢占/回收、图鉴与碎石钱包。17协议已做原生路径验收；兵符18条文本技能已进入真实战斗，美术暂用可用贴图，详见[兵符合入记录](docs/reverse/rune-lifecycle-integration.md)。炎山焰径也已接入真实双队战斗、星条件和奖励存档，缺失高难度采用明确标注的[可调本地数值](docs/reverse/yanshan-difficulty.md)。

冥沼地道已独立接入双队真实战斗、七类特性、每日次数/永久解锁、原子收益、周榜邮件称号、35日凭证及本次两场战报。原生动画自然播放与回放、失败无收益、冷登录均已验收；数值和缺失技能细节采用标注来源的本地配置，见[冥沼发布与回放记录](docs/reverse/mingzhao-record-playback.md)。

寻宝也已接入原生单抽/连抽、双页刷新、累计幸运值领奖及原子存档；缺失奖池使用明确标注的可调本地配置，见[寻宝记录](docs/reverse/treasure-settlement.md)。

将星录已接入原生培养、心愿单、阵图重置、原子返还、武将基础属性/战力及五类阵图战斗技能；详见[培养记录](docs/reverse/soulbook-settlement.md)与[战斗验收](docs/reverse/soulbook-combat.md)。

龙脉已接入真实共享等级、装备/神兵/宝器强化/命格、激活与槽位管理、原子扣费、驻留限制及即时属性同步；原生全流程和竞技场录像验证见[龙脉验收](docs/reverse/dgn-settlement.md)。

军团战已独立接入原始城池NPC、专用布阵、真实战报伤害、占城排名及结算共享宝箱，挑战收益和领取同事务保存；全量1682项通过，原生战斗与奖励窗口冷登录验证见[军团战验收](docs/reverse/guild-war-settlement.md)。

兵符18条文本技能已接入真实战斗，含低血无敌/治疗/反击、限次斩杀/免费施法和各类条件被动；见[首批被动](docs/reverse/rune-combat-passives.md)与[触发/冷却/次数验收](docs/reverse/rune-combat-triggers.md)。

经典七日登录已恢复真实注册日解锁、原生领奖、完整奖励/存档、拒重与领完入口隐藏，见[七日登录验收](docs/reverse/seven-login-settlement.md)。

普通装备、金装与宝器120条原配方已接入手动/批量合成，普通装备支持只读一键预览与原子执行；保护穿戴及强化实例，详见[合成验收](docs/reverse/ordinary-crafting-settlement.md)。

背包74种自选礼包、667个原始选项已接入真实兑换、批量奖励、资源钱包与原子存档，见[自选礼包验收](docs/reverse/gift-selection-settlement.md)。

13种铜钱/元宝包与10种固定礼包已修复真实使用、批量、全部奖励和原子落盘，元宝包误进自选窗的问题同步修复；见[道具使用验收](docs/reverse/bag-consumables-settlement.md)。

103种随机礼包与三个节日嵌套包已接入原奖励、批量抽取、持久游标与原子落盘；概率缺失采用明确的[本地等概率策略与验收](docs/reverse/random-gift-settlement.md)。

背包出售已恢复229种原售价、四币收益和整批原子结算；166种空售价及穿戴/培养物品保护、原生报价和冷登录见[出售验收](docs/reverse/bag-selling-settlement.md)。

15条战马碎片配方已恢复真实批量合成，独立坐骑编号可接图鉴与穿戴/培养；事务、容量和原生冷登录见[碎片合马验收](docs/reverse/horse-fragment-settlement.md)。

战马图鉴激活已修复提交后才成功、即时已激活显示、真实收集头像及回收后的永久属性；原12组合/双将冷登录见[图鉴验收](docs/reverse/horse-handbook-settlement.md)。

羁绊链接已接通三魔武将的动态共享成长、装备/宝器/神兵、同战互斥与100元宝解除，保留真实物品归属；见[链接验收](docs/reverse/hero-link-audit.md)。英魂已补原始游魂费用、精确同名五星材料、培养返还、觉醒及15星门槛和连续升级/冷登录，见[英魂验收](docs/reverse/brave-soul-settlement.md)。升星/觉醒材料的后台刷新、计数和继续手选保护见[材料选择验收](docs/reverse/hero-material-choice.md)。兽灵已接入真实激活、穿卸/转移、上阵攻击、重复返还和到期清理；续期与属性叠加采用标注的本地规则，见[兽灵验收](docs/reverse/animal-soul-settlement.md)。兵法已接入原表研习/进阶、三本全局属性与十五档战斗技能，支持炎山材料即时研习，见[兵法验收](docs/reverse/hero-method-settlement.md)。武阁已接入原始培养/升星费用、共同星级属性及四职业十二档战斗天赋，见[武阁验收](docs/reverse/hero-attic-settlement.md)。锦囊方案已接通保存/编辑/跨将套用、实际实例移动、扩容与一键穿脱，见[方案验收](docs/reverse/jinnang-scheme-settlement.md)。玩家资料已恢复在线/离线真实上阵属性及原生详情，查询无存档副作用，见[玩家资料验收](docs/reverse/player-inspection.md)。武将分享已恢复真实按钮、持久快照/聊天历史和冷登录旧链接，见[分享验收](docs/reverse/hero-share.md)。五类装备分享也已恢复原生列表、持久属性快照及冷登录链接，见[装备分享验收](docs/reverse/equipment-share.md)。聊天冷登录保留最新20条且重拉去重，见[历史修复](docs/reverse/chat-history-order.md)。当前最新完整回归2198项通过；整体可玩性仍按项目流水持续补齐。
## 首次运行

标准环境：**Windows + PowerShell、Git for Windows、Node.js 24.x**。浏览器验收使用 Edge 和仓库锁定的 playwright-core；服务端无第三方运行依赖。

```powershell
git clone https://gitee.com/zhang99034/bwxx.git
cd bwxx/server
node src/start.mjs
```

浏览器打开 `http://127.0.0.1:9000/sgh5/formal/mling/mini/index.html`。HTTP 默认 9000，WebSocket 默认 9001；数据库首次启动自动创建于 `server/data/save/game.db`。也可在仓库根目录运行 `server/start.cmd`。

`server/config.json` 是可运行的本地配置；环境变量优先。`GM_KEY` 只保护 HTTP 管理接口，不保护游戏内 GM 协议，也不提供玩家账号认证。仓库默认口令仅用于本机开发；对外部署前还须完成[身份与授权边界](docs/architecture/server-authoritative.md)中的事项。真实凭据不得写入提交或远端 URL。

## 环境检查与自动回归

在 `server/` 下执行：

```powershell
npm.cmd ci
node tools/checkEnvironment.cjs --browser
node --test tests/*.test.ts
# 可离线重新生成隔离客户端；不依赖服务启动
node tools/prepareAcceptanceClient.mjs --offline
```

在线验收必须使用隔离 HTTP19000 / WS19001 和独立数据库，详见开发文档。单元测试通过不等同原生界面和真实玩法全部通过。

## 目录与必要资产

| 路径 | 用途 |
|---|---|
| `server/src/` | 当前 TypeScript 服务端 |
| `server/tests/`、`server/tools/` | 单元回归、协议和原生浏览器验收、客户端补丁 |
| `server/data/config/`、`server/data/local-gameplay/`、`server/data/protocol/`、`server/data/placeholders/` | 数值表、本地集中规则、运行协议和最后兜底素材 |
| `client/` | 原生 H5 入口、引擎与已修复客户端 |
| `resources-merged/` | HTTP 的 APK 真实资源兜底；运行依赖，不能当缓存删除 |
| `server/data/acceptance-client/` | 隔离端口覆盖的主 JS 和列表配置；现有测试直接引用 |
| `protocol/` | 协议源表；修改时须核对服务实际读取的 `server/data/protocol/` |
| `reference/third-party/` | 本地与 8827 可读客户端、协议和历史玩法证据 |
| `reference/python-server/` | 旧 Python 实现源码，仅供机制比对，不是启动入口 |
| `tools/` | 离线逆向、资源修复和文档自检 |
| `docs/reverse/` | 独有协议、配置和战报消费规格 |

账号数据库、认证抓包、日志、截图、缓存和验收输出保留本地或外部备份，由 `.gitignore` 排除。**没有清空账号池**；新 clone 不携带旧账号。

## 日常同步

所有协作者按 [开发协作流程](docs/协作规范.md) 执行。新任务从最新 `origin/main` 创建独立分支；继续已有任务时使用原工作分支。

```powershell
git status --short --branch
git remote -v
git fetch origin
# 仅新任务创建分支；替换为自己的协作者标识和任务名
git switch -c work/alice-jinnang-20261024 origin/main
# 在工作分支修改、验证，选择本任务文件提交
git diff --check
git add path/to/changed-file
git commit -m "说明本次修改"
git push -u origin HEAD
```

分支同步、冲突处理和合入 `main` 的步骤见协作流程。存档与凭据保留本机。仅操作当前仓库及其隔离环境。

普通金色锦囊已接入全部34原始指定配方，叠堆材料可逐单位选择，精确扣费、动画后奖励与真实穿戴/冷登录均已验收，见[锦囊合成记录](docs/reverse/jinnang-crafting-settlement.md)。

特殊锦囊已接入原20/40/70/100%概率、叠堆选择、失败提示及持久化结果；失败材料结算使用明确标注的[本地策略与验收记录](docs/reverse/special-silk-crafting-settlement.md)。

武将碎片分解已覆盖111种原始道具与三档返还，精确扣所选库存、原子到账和原生预览/冷登录已验收，见[碎片分解记录](docs/reverse/hero-fragment-resolve-settlement.md)。

武将升星页已接入权威下一星属性预览，与实际升星保持同一完整属性口径，预览不改变角色/材料/存档，见[升星预览记录](docs/reverse/hero-star-preview.md)。

武将转化已接入40条原配方，精确材料和培养返还、同ID神兵转换、锦囊/战马退回及冷登录均已验收，见[武将转化记录](docs/reverse/hero-conversion-settlement.md)。

首次自动布阵已修正即时保存及武将上阵标记、队伍战力同步，原生保护提示与冷登录已验收，见[初始布阵同步记录](docs/reverse/initial-formation-sync.md)。
