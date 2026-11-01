# 通用活动与共享抽奖存档边界（2026-11-01）

基线main aecab03，分支codex/activity-common-boundaries-20261031。初始9项基线全部失败，activity-common-boundaries-baseline.log：冲级、充值天数、周末礼包、累计消费四查询会建立默认activity，两种每日查询还会提交无关pending钱包；四种业务拒绝仍提交默认值和待保存内容。每日视图直接改写旧周期记录。额外坏JSON基线13项中2项失败，activity-common-bad-json-baseline.log：冲级和周末领奖会把不可读SQL当空档发奖。共享点将台、马庄、原石三个查询另有3项失败（其余22通过），activity-shared-draw-read-baseline.log，证明原客户端进场查询也会先初始化同一activity模块，不能只修四个通用处理器。

四个通用查询19011/19101/31501/19329、四个抽奖查询30607/30611/19305/19306现在使用previewPlayer脱离真实缓存读取。默认值、充值周期和每日周末投影只存在于本次视图；真实支付、成功领奖或抽奖仍按原规则在事务内推进。充值至少六元计一天、所有档领完后下一天换轮、周六/周日/周一对应礼包、永久冲级/消费记录与原奖励均保持。没有新增活动周期或把未开放候选注册进主线。

activityCommonState服务校验已存在通用字段的根结构、计数、日期及领奖数组，不修复、不清空旧记录；共享抽奖片段和元数据保持。4种通用领奖、9种抽奖写操作，以及真正充值计天入口，同时验证持久SQL和当前缓存。坏JSON/null/数组根、异常通用字段会拒绝，有效pending缓存不能掩盖坏SQL。13种业务res0通过现有Player事务恢复默认值、周期投影、dirty和原有待写数据后返回原错误；成功回包及资源通知仍等实际持久化后发送。共享抽奖片段自身更深层的历史格式不在本批统一校验器内，没有声称所有活动旧档均完成审查。

34项新增活动回归覆盖四查询、全部13种拒绝、真实协议编码、缺省与坏SQL/缓存、日期及周期纯投影、坏持久记录遮蔽、成功周末领奖保留其他抽奖数据；另加真实充值面对坏activity SQL时资源、VIP/角色列和记录整体回滚。旧两项每日查询测试改为断言零事务；三项阶段奖励夹具原来依赖面板创建charger/jade，现在明确种入相同旧数据，原成功、部分写失败、幂等和资源断言继续运行，没有删除经济测试。

完整回归首次3145/1暴露跨月战令GM进阶混用真实时间：固定测试时钟10月已买到3级，实际11月的默认getSiegeSave先把月档重置，进阶只到11级。gmAdvanceOrder现在默认使用Player.now，并保留显式时钟参数及旧无now夹具兼容；旧happy-path夹具传其TEST_NOW。新增真实SQLite/Player的2000年1月时钟验证3→13级、原200经验和月份保持、重新加载与重复激活不再升级。没有改动战令费用、月规则或其他GM指令。

最终完整3155/0、0跳过、90.528秒，activity-common-boundaries-final-full-tests.log；相关90/0、4.930秒，activity-common-boundaries-focused-tests.log。中间完整3146/0还未包含后来追加的9种抽奖拒绝回归，不作为本批最终完整数量。

新增--activity-common严格使用19970/19971及activity-common-boundaries目录，独立activityBoundaryBrowserAcceptance.cjs。新增时发现与旧activityCommonBrowserAcceptance.cjs名称冲突，已改独立名称并逐字恢复旧文件，旧脚本Git差异为零。原客户端的4个真实领奖按钮全部实际点击，SQL分别记录15级、100001充值档、周六礼包1、消费档1；准确增加400元宝、250000铜钱、150000武将经验、450碎片，保留共享原石进度和note。随后实际协议完成点将台/马庄/原石单抽，同库真IPC重启后核对完整activity、钱包及背包一致，重复四种领奖拒绝且保持SQL。

正常5项/实际冷恢复5项通过；其他三个账号为坏JSON、坏consume字段、缺activity，进场、8种查询和4种被拒请求都保留原始SQL与资源。两轮页面/资源/原生分发错误0，隔离服时钟finally恢复均true。最终日志activity-common-boundaries-release-native.log输出NATIVE_OK，目录activity-common-boundaries/optimization-1793525686892，正常activity-common-browser-1793525687921、冷activity-common-browser-1793525707122。最初截图发现冷客户端还在逐帧处理登录旧包，不能仅凭WebSocket已收新包就认定画面更新；现在同时等待真实客户端模型start_time与timeLab日期更新为2026-11-07再截图。报告另保留接收包时段序列和真实GM查询的当时服务器时钟，没有给客户端注入日期或领奖数据。已实看冷周六200元宝/100碎片已领及正确日期；该截图还有原挂机满额提示，未将它描述为已修复或无覆盖的界面。

既有--cycles原生正常2/实际冷2通过，activity-common-boundaries-cycles-native.log，目录cycles-and-rewards-audit/optimization-1793525396695，正常cycle-browser-1793525397935、冷cycle-browser-1793525410120。VIP0/VIP13分别720/2040分钟、准确倍率与上次领取时刻、固定活动截止和永久领奖防重继续通过；页面/资源错误0，已实看冷VIP13游历2040。四个使用端口19970/71、19770/71均实际绑定探测确认释放。正式端口、数据库、时钟和已有备份不动，长时间稳定性暂缓。

本批开始fetch发现协作者远端0774dfe改写到ac98e01，按实际内容重新比较，不按旧哈希盲目合并。新增玉石同位置候选和跨服测试留待下一批独立复现审查；本批保留原活动/跨服候选隔离状态。

发布：业务9c4d7e7、合并0a96026，工作分支已推送；合并相关90/0、2.173秒，activity-common-boundaries-merged-tests.log。提交及合并前fetch均ac98e01，主线入口和持续计划同步发布后核对远端引用。
