# 段位赛默认注册与入口接续（2026-11-11，验收中）

起点 `1a37e7ce`。前批普通/王者、镜像、战令、首达、排行、赛季邮件/称号及单场奖励已分批验证，但默认 `createModules()` 没有三个模块，`R12067.kfdan_status` 恒0；原生验收启动器还临时注入模块和强制状态。因此现有成果尚未成为默认玩家可达玩法。

本批统一注册 `DuanModule`、`DuanOrderModule`、`DuanMirrorModule`。普通/王者世界状态按原100级世界门槛，角色100级和玩法操作原有守卫保持；原1302仅在两个真实模块齐备时开放既有模拟购买契约，支付规则不变。镜像注册只提供协议与生命周期，2020历史活动保持关闭，必须显式配置新的服务器事件才可开放，不自动重排原活动。

`duanActivation.test.ts` 从实际 `createModules()` 建完整注册链：核实唯一处理器及14318仍归DragonArena、世界门槛/异常值、低等级登录不建权益、真实比赛一包→真实1302→冷领取拒重、历史镜像关闭/显式新事件开启。五项基线0通过/5失败（805.5883ms），接线后5通过/0失败（1024.707ms）；日志 `codex-plan-20261111-activation-baseline.log`、`codex-plan-20261111-activation-first.log`。

两套段位原生启动器已移除临时模块注入；普通/王者启动器不再改写12067，只校验默认模块和处理器确实存在。隔离目录、端口和赛季/活动测试时钟仍由原保护检查限制。

扩大相关、全量与默认链原生暖冷验收进行中，尚不视为发布完成，不合main。持续目标active。

扩大相关实际通过883项/0失败/0跳过，227805.1948ms，`node --test --test-reporter=tap tests/duan*.test.ts tests/welfare*.test.ts tests/dragonArena.test.ts tests/battleRecord*.test.ts tests/animalSoulEconomy.test.ts`，日志 `codex-plan-20261111-activation-related.log`。实际注册审计为88模块/633处理器/0重复，静态候选146；这是处理器覆盖，不代表全部候选是真实玩法缺口。

默认链普通赛原生 `--duan-native-first` 已暖6/真实停服同库冷3通过，`duan-native-first/optimization-1794409609802`：暖 `duan-browser-1794409612478`、冷 `duan-browser-1794409830227`；脚本/原客户端/实际资源错误各0。暖取消0，冷另有一条同源音频取消，已重取核HTTP200/511403字节并单列。实际查看普通胜利2000/20/20整包及升白银后的下一档奖励页，未依赖强制开放状态。

已确认下一项：镜像当前只接受代码接口显式排期，默认配置尚不能配置新事件；后续补配置接线和启动/重启的原截止保护，不以历史活动自动重开代替排期。

当前运行时代码全量通过14766项/0失败/0跳过，931562.2646ms，`node --test --test-reporter=tap tests/*.test.ts`，日志 `codex-plan-20261111-activation-full.log`。该轮与串行原生流程共享两逻辑核心预算，耗时仅作本轮记录。

王者暖6组通过，`duan-native-king/optimization-1794410031911/duan-browser-1794410034573`；冷 `duan-browser-1794410247937` 已验证存档/已领奖保持，但再次切大师页签时无14307请求，未计整体通过。实际查看failure.png仍选中“我的录像”，原生代码显示弹窗500ms缩放，而工具仅等300ms就取点击坐标。工具改等原`m_isShowTweenning`结束及容器最终scale/alpha后取真实鼠标点击位置，不改业务或直接调用页签控制器；原库冷复验待续。失败日志 `codex-plan-20261111-activation-native-king.log` 保留。

后续原库实际重启后的冷复验已通过3组，`duan-browser-1794411199514`、`codex-plan-20261111-activation-native-king-cold-retry.log`；复用原独立SQLite/端口/环境，执行忽略目录的 `node data/runtime-verification/duan-activation-resume.cjs data/runtime-verification/duan-native-king/optimization-1794410031911 --duan-native-king`。真实鼠标切页签、榜单第7名和外部录像完整结束均通过，脚本/客户端/实际资源错误0；另有一条同源音频取消，已重取HTTP200/511403字节核验。上一段失败历史保留，不替换日志。

镜像默认注册链 `--duan-mirror-ranking` 暖6/真正停服同库冷6通过，`duan-mirror-native/optimization-1794410524689`：暖 `mirror-browser-1794410526628`、冷 `mirror-browser-1794410756352`。真实三胜升白银、三人阵容及国家加成、首达与6/6/10单场、冷第4场128牌、真实排名/外部105只读均保持，普通存档仍未创建。脚本/客户端/实际资源错误各0，暖另有1条已重取核验的媒体取消、冷0。实际查看暖真实第1名及外部两位30级/8232战力阵容图。

赛季默认链 `--duan-native-season` 暖6/真正停服同库冷3通过，`duan-native-season/optimization-1794410938081`：暖 `duan-browser-1794410940238`、冷 `duan-browser-1794411128423`。离线跨季两封原生邮件准确1600荣誉/300元宝，前六真实传奇、天下无双原生佩戴和固定失效时刻、历史战绩均通过；脚本/客户端/实际资源错误各0，暖另有1条已核验媒体取消、冷0。实际查看冷邮件已领取800/150及6250元宝图。

默认注册业务已提交/推送 `6d758896`；本批已完成原生接线验收，继续[显式镜像排期](duan-mirror-config-20261111.md)后再整理段位整体主线发布，不将本批等同最终相近可玩性目标达成。
