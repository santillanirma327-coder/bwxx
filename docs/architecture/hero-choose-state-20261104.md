# 自选新将自身持久状态保护（2026-11-04）

状态：实现、回归、原生及合并复验通过，发布主线。负责人Codex，基线 `56694cb`，分支 `codex/hero-choose-state-20261104`。主线起始已发布并核实远端，工作树起始干净，Windows/PowerShell、Node.js24.22.1。

当前自然日暖/冷四份SQLite确认自身坏JSON和字符串total仍扣10张1000290券、发10将且覆盖证据，冷累计拼成字符串010；`server/data/runtime-verification/hero-choose-state-probe/probe-1793797741574/report.json`、`hero-choose-state-preflight01.log`。

范围：自选核心字段及选择身份、可选旧日字段的真实SQL/pending与保存保护，19340/19341/19342/19343和共享入口/统计、登录绑定前边界。保留原四个选择/各自奖池、选择切换不清累计/保底、原费用/100选中UP保底/十连最低四星/累计碎片奖励，以及原周历、24小时免费和每日1000。当前自然日验收，不执行改系统或游戏时钟命令。

1. [x] 核对四份SQLite、真实选择/迁期/领取及共享调用，独立分支补正式失败基线。
2. [x] 最小schema与实际来源、保存、绑定和请求边界；保留可选日字段/metadata和合法历史值，不自动修复坏选择。
3. [x] 专项294项、相关898/0，补核心夹具后扩大相关910/0；首轮完整9787通过/1夹具失败，修正后最终完整9788/0（516676.9661ms）。
4. [x] 当前自然日原客户端真实鼠标选择、招募、累计领奖/坏档拒绝/修复重试及真正停服同库重启；新套件正常5/真正冷1及旧限招正常5/真正冷1通过，实际查看关键图。
5. [x] 实施d7e4397推送，合并6e24b07且src/tests/tools树一致，合并后910/0（14492.8748ms）；入口和计划同步，最终推main核实远端后继续下一项。

正式9000/9001、玩家库/备份和时钟不动；测试与浏览器共享affinity3/Idle两核预算，浏览器串行，不跑长时稳定性。

## 已取得的证据与实现

旧版188项正式基线12通过/176失败（1897.7464ms），`hero-choose-state-baseline01.log`。最终新增294专项，覆盖坏JSON、核心字段、真实SQL/合法pending独立校验、五种后台保存、只读目录/统计、绑定前登录/顶号及部分SQL写后失败回滚重试；正常选择保留99保底、累计、免费时间与历史，30档精确发新选武将5碎片一次，下一抽给选中五星。13文件相关898通过/0失败（14149.9272ms），`hero-choose-state-target03.log`；前轮282专项及原11项293/0、886相关通过也保留原日志。

额外旧版三份SQLite：已知期selected=1000180仍允许19343/30成功，冷SQL和pending把原碎片奖重定向为5张无关券，30→35；暖SQL被缓存旧选择覆盖。证据`hero-choose-selected-probe/probe-1793800959730/report.json`、`hero-choose-selected-baseline03.log`。前两轮探针因复制服务后资源相对路径失效退出，修正隔离脚本为绝对资源URL后才成功；不计通过。

新增`heroChooseStateValidation.ts`，核心total沿用int16、其他协议字段int32，sinceUp保留非负安全历史累计；claimed保留合法未知历史和重复项。可选dailyDay/dailyUsed保持旧档兼容，仅校验实际日历。已知配置期选项必须属于该期原四名UP，未知旧期仍按原迁期策略投影；GameData显式传入读/保存注册，后续普通读取不能削弱选择归属校验。19340安全关闭、19341/42/43拒绝，19002只关闭坏入口，12390/type14为0/0，角色绑定/顶号前拒绝；无费用、奖池、保底、周历或配额改动。

## 原客户端及真正重启

业务提交`f051cfe`。运行`node tools/runOptimizationAcceptance.cjs --hero-choose-state`，当前自然日期、隔离20930/20931、OPEN_TIME=0；不执行10110或其他时钟指令。工具新建两个隔离角色，正常5/真正冷1通过，`hero-choose-state-native01.log`，目录`server/data/runtime-verification/hero-choose-state/optimization-1793801135200`。

- 健康面板后仅注入selected=1000290真实SQL，原鼠标30档、改选确认和十连均拒绝，不发奖/不扣券/不覆盖；19002关闭本入口，12390/type14为0/0。
- 第二个实际连接顶号被拒绝，原在线者保留；原设置事务和断线清理均保留坏原文。
- 仅修复注入行后实际鼠标点第二候选单选框与确认，保持99保底、累计30和全部其他状态；原30档精确发徐庶碎片5个一次，券数不变。随后原十连发10个唯一实例、扣10券、增加50000经验，第100抽给选中徐庶五星，日用量10。
- 缺daily字段旧档信息不写回，原免费按钮发1将/5000经验，不扣券，初始化实际日用量1和24小时免费冷却。
- 再注入坏JSON，原十连拒绝并实际断线；父进程真正停服再启动同一个SQLite，登录在绑定前拒绝。仅恢复该行后原十连继续，券10/10、日用量20/1000，30档不重复；第二旧角色精确恢复。

已实际查看30档徐庶碎片5个整奖、正常十连完整10卡（含徐庶五星，券20/10、日10/1000）、坏档冷登录提示，以及修复冷后完整10卡（券10/10、日20/1000）。没有资源失败、pageerror或原生协议处理异常。

旧限招`node tools/runOptimizationAcceptance.cjs --limited-recruit-state`正常5/真正冷1通过，`hero-choose-state-old-limited01.log`，目录`limited-recruit-state/optimization-1793801546777`；冷后完整10卡、券12/10和日20/1000截图已实看。

首轮完整`hero-choose-state-full01.log`为9787通过/1失败（628658.9448ms）：coreSafety的顶号夹具只提供repo/config，缺GameData，新增归属校验按配置缺失拒绝。修正该测试为现有WORLD_DEPS真实配置（3c9bb8e），业务不放宽；14文件相关910/0（14440.9809ms），`hero-choose-state-target04.log`。最终完整`hero-choose-state-full02.log`9788通过/0失败（516676.9661ms）；失败首轮保留，不计通过。

## 发布与下一项

合并后14文件相关`hero-choose-state-merged01.log`910通过/0失败（14492.8748ms）。工作分支业务f051cfe、夹具3c9bb8e、实施d7e4397均已发布，主线6e24b07运行时树一致；文档/资源1023项0失败，最终入口更新后再检查、推main并ls-remote核实。

下一项仅复现：新将碎片招募暖/冷四份SQLite坏JSON/字符串total仍扣10券、发道具并覆盖，`new-hero-state-probe/probe-1793801235805/report.json`；150草案旧版8通过/142失败（2509.7098ms），`new-hero-state-draft-baseline01.log`。另冷/pending的goldUsed=-20或字符串0仍允许2500元宝十抽并写-10/字符串010；暖缓存原20次正确拒绝，`new-hero-gold-probe/probe-1793802711169/report.json`。首轮金抽探针遗留变量kind退出，修正后才取得六份证据。当前批次不混入其业务，发布后独立分支继续。
