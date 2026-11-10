# 神器搜寻自身来源与次数保护（2026-11-11）

状态：已合main，合并 `5c8f6bbe`。负责人Codex，分支 `codex/continuous-capacity-20261110`，起点 `dc69e832`。目标继续补齐8827可玩性，本批先修已复现的31402错误来源发奖。

业务已提交 `e537b44c`，src树 `328a480231bc352efe8f3bbefc9dc9f7b10ae69d`，主线与验收分支一致；合并后扩大相关2236/2236通过（11356.7312ms，`continuous-20261111-artifact-search-postmerge.log`）。最终同套件复跑 `continuous-20261111-artifact-search-native-final.log`、`artifact-search-authority/optimization-1794331124048` 再次完整NATIVE_OK，暖2/冷2、错误全空，最终暖付费/冷付费截图已查看。

前批4份真实SQLite/World/公开31402分别确认：实际SQL免费/元宝额度已用完、坏JSON、负免费次数，以及pending字符串抽取游标，均仍res=1单抽发奖并覆盖来源。脚本 `server/data/runtime-verification/artifactSearchProbe20261111.mjs`，报告 `artifact-search-probe-1794328585819/report.json`、日志 `continuous-20261111-artifact-search-probe.log`。

范围：保护神器自身免费/元宝用量、累计随机游标和日期实际SQL及pending；31401独立投影，拒绝来源冲突；正常抽奖、后台保存/fresh Repo和登录绑定前共同保护。与前批31305库存校验组合，不能后注册覆盖守卫。保留原每日3次（特权另3）、罗盘优先及220/2000元宝、原池/随机序列和返还语义。原重置日期口径先按现实现校准，不借此次来源修复擅自重设计抽奖周期。坏来源、旧可选字段、合法跨日/未来日期、保存失败及原生暖/真正冷恢复均需验证。

预计变更源校验服务、artifact模块、Player构造、登录及31305组合校验，补专项/相关/全量和独立原生工具；正式9000/9001、正式库与系统时钟不动。

## 实现与边界

新增 `artifactSearchStateValidation.ts` 保护实际SQL/pending的免费及元宝用量、累计随机游标、真实日期和原库存结构。Player构造安装Repo守卫覆盖fresh Repo后台保存、登出及其他玩法事务；登录在绑定/踢旧会话前拒坏源。31305共用同一校验，后注册不再丢搜寻守卫。合法跨日可清当日用量，累计游标永不回退；未来日期不倒退，旧缺可选字段只在成功抽奖时初始化。日期沿用原宿主本地日，不宣称本批已经改成world上海日界。

31401使用独立预览，查面板不创建真实神器/背包默认、不重置真实次数或dirty。31402把来源核验、周期初始化、支付/发奖/游标及保存纳入同一同步事务；配置尚未改，完整失败回滚后只发失败。成功后普通背包和角色余额先于原31402消费，确保最后一枚罗盘耗尽即时转付费按钮；耗尽免费时回复下一本地零点刷新时间，原客户端不再把0误当免费已刷新。这两处实际界面缺陷来自本批原生验证，并补真实回包顺序回归。

保留管理员原“重置每日次数 神器”功能，显式维护入口仅原子替换指定次数且保持累计游标，完成或失败立即恢复普通存档守卫；不以放宽常规校验兼容GM。测试涵盖写后失败与重试、重置后普通回退仍拒绝。

## 自动回归

初始 `node --test --test-reporter=tap tests/artifactSearchAuthority.test.ts` 27项全失败（1075.8932ms，`continuous-20261111-artifact-search-baseline.log`）；最终本文件46项，覆盖SQL/pending坏字段/坏JSON/同日回退、只读查询、后台fresh Repo、分解后守卫组合、合法修复、10006/10007暖/冷/接管登录拒绝及修复、合法跨日/未来日期、旧缺字段、游标安全上限、3处部分SQL失败和显式维护重置。

最终相关命令 `node --test --test-reporter=tap tests/artifact*.test.ts tests/siegeCombat.test.ts tests/heroMethodEconomy.test.ts tests/*Authority.test.ts` **2236/2236通过**（11064.6767ms，`continuous-20261111-artifact-search-related-final3.log`）。完整 `node --test --test-reporter=tap tests/*.test.ts` **13979/13979通过，0跳过**（145330.0886ms，`continuous-20261111-artifact-search-full-final3.log`）。原始输出均在忽略的 `server/data/runtime-verification/`。

过程失败保留：初版用了Node strip-only不支持的参数属性，立即改普通字段；首全量13967/1是旧攻城夹具整包替换神器时丢已存日期，改为保留无关字段后重跑13976/0。后补管理员重置回归发现Repo先单独校验旧值，初版特权回调误把旧值也当重置结果，修正双阶段校验；随后最终13979/0。没有放松同日次数/游标回退保护。

## 原生与冷恢复

新套件 `node tools/runOptimizationAcceptance.cjs --artifact-search-authority`，21300/21301、独立SQLite/客户端/输出。`continuous-20261111-artifact-search-native4.log`、`artifact-search-authority/optimization-1794330562867` 完整NATIVE_OK，暖2/真实停服同库冷2，page/native/request错误全空，SQLite完整性ok。已查看暖5780元宝/9次、冷5560/8次及坏档登录拒绝截图。

- 原发送器31401在SQL用完次数、坏JSON、负免费、坏游标时不返回假健康面板；同一暖客户端原免费按钮全部拒绝且资产/SQL/成功通知保持。
- 修复后原按钮三次免费、一次罗盘，接原220元宝确认：免费used3、buy1、游标5、罗盘0及5780元宝，界面和SQL一致。
- 实际停服重启同角色保留全部经济总量、次数和游标，再原220元宝购买至5560/buy2/游标6，原生实际paid入口正常；坏神器JSON原登录在绑定前拒绝。

前3轮失败解释：native首轮真实发现next_free_time=0使耗尽后仍显示免费按钮；native2真实发现罗盘消耗后背包通知落在31402之后而未弹付费确认，均修运行时并补回归。native3暖完整通过，冷严格对象比较发现既有登录资源迁移将70000物理63转入钱包-77；工具显式将原预期的63与钱包合并，再严格比较其余状态，不改生产迁移或掩盖经济差额。native4完整重跑通过。

共享原生补验：`--artifact-dismantle` 的 `continuous-20261111-artifact-search-dismantle-native.log`、`artifact-dismantle/optimization-1794330781867` 完整NATIVE_OK，暖3/冷2；`--rank` 的 `continuous-20261111-artifact-search-rank-native.log`、`rank-query/optimization-1794330917138` 完整NATIVE_OK，暖13/冷11。未改变原分解返还、排行必要来源及真实成长规则。

下一批已独立复现搜寻奖励/费用配置边界：正确选择160级实际配置行后，1000260堆2147483597再发100写2147483697且仍成功；无效bonus被跳过仍消耗次数；原-5元宝配置被截为1并实际6000→5999。脚本 `artifactSearchBoundsProbe20261111.mjs`、`continuous-20261111-artifact-search-bounds-probe2.log/json`（JSON文件名无2）、仅隔离探针，尚未修复这些边界。首探针误选1行而160级实际2行，不计费用/bonus证据；修正后独立重跑才采用。不能将本批来源验收当作奖励配置全部已保护，持续目标active。
