# 成就武将觉醒来源保护（2026-11-04）

负责人Codex，基线fbcbedd，分支`codex/achieve-awakening-state-20261104`。正式实例、玩家数据、时钟和备份不动；测试/验收共享affinity3/Idle，原生串行，持续目标active。

## 复现与最小修复

四份真实SQLite `achieve-awakening-probe/probe-1793735615260`确认hero.wake_lev字符串1及负1在暖/冷4601仍发1000080物品5个、持久领取状态2，坏hero原文仍在；日志`achieve-awakening-preflight01.log`。保留已达资格不能代替检查实际持久来源。

最终57专项对正式旧版3通过/54失败（1126.765ms），日志`achieve-awakening-baseline03.log`；覆盖SQL/pending、查询/领奖、五类后台保存、精确修复、独立Repo、登录/顶号和历史观察副作用前检查。前两次忽略目录草案分别55项3/52、57项3/54。

沿用heroProgressValidation，只补存在的wake_lev为非负安全整数，保留缺失旧字段、零、超配置但数值合法的字段和metadata；不新增觉醒等级配置上限、星级、武将归属约束。rememberHeroAwakening在历史进度默认/写回前独立检查真实hero SQL/pending。原getter及登录守卫继续在默认/角色绑定/顶号前拒绝；后台/断线/附带保存不能覆盖坏原文。

首轮相关1854通过/1失败（88710.2935ms），唯一旧测试把负数/小数与重复编号混合后预期继续计算；改为只验证数值合法但超配置、零及重复编号不重复累计，损坏数值整条拒绝由新专项覆盖。修订后扩大相关2144/0（180121.2904ms），日志`achieve-awakening-focused02.log`；业务46255bd。完整结果后续追加。

## 原客户端与真实同库重启

新增`--achieve-awakening-state`，独立20720/20721、新SQLite及客户端覆盖目录，命令`node tools/runOptimizationAcceptance.cjs --achieve-awakening-state`。正常5组/真正冷1组通过，页面/资源/原生派发错误0；日志`achieve-awakening-native01.log`，目录`achieve-awakening-state/optimization-1793736146404`。

原101/4601/4602按钮真实鼠标拒绝字符串觉醒SQL，397项面板归零；真实顶号、26秒后台、成功设置事务、拥有者断线及12秒离线保留坏字段。精确恢复一行后原按钮发500元宝及百年杜康5+5个，强化装备、付费、metadata与历史保持；重登及真正停服同库重启后坏字段明确拒绝，修复正常进入、已领保持并拒重。4601完整5个百年杜康弹窗已实看。

原升星/觉醒材料选择工具接入`--hero-material-choice`独立20730/20731，新增真正停服同库重启分支；正常6组/真正冷2组通过，日志`achieve-awakening-gameplay-native01.log`，目录`hero-material-choice/optimization-1793736282750`。原材料弹窗通过真实点击保留精确临时/提交ID，父级20000刷新仍可取消/重选，真实确认只扣所选武将和原费用（首觉醒20000材料），成长/获得历史同事务；重复请求及正常重登、真正停服同库重启不重复扣费，精确武将/背包/钱包/历史保持。冷觉醒页已实看；页面武将立绘和部分图标空白属于既有资源显示范围，本记录只确认上述原面板及实际模型/结算行为。

## 下一批独立预审

四份SQLite `achieve-soul-probe/probe-1793736397368`确认brave_soul_status字符串1/负1在暖/冷5901仍发1000600物品100个、状态2，原损坏hero行仍保留；日志`achieve-soul-preflight01.log`。另四份SQLite `achieve-soul-level-probe`确认英魂等级字符串10/负1在暖/冷5921仍发同样完整100奖励，日志`achieve-soul-level-preflight02.log`（首轮误用不存在5919的拒绝不作为缺陷证据）。英魂状态/等级消费语义及合法旧字段下一批单独对照，不在本批扩大限制。

旧战法来源原生首轮`achieve-awakening-old-tactics-native01.log`失败，Missing packet12503；协议日志仅收到101的真实请求且返回res0，页面/资源/派发错误0，后续按钮鼠标未产生请求。原截图显示原成就面板，暂不判业务回退；不修改运行时，换新隔离库重跑，结果后续追加。

旧战法第二轮不修改脚本或运行时，`achieve-awakening-old-tactics-native02.log`正常5组/真正冷1组通过，目录`achieve-tactics-state/optimization-1793736706798`，页面/资源/派发错误0；首轮失败不计通过。2144相关及所有新旧原生闭环与业务46255bd运行时一致，文档/资源919项0失败，完整仍在收齐。

原始日志、SQLite、截图和探针仅保留在忽略目录`server/data/runtime-verification`。原战法页面卡片区空白已列为后续独立问题，未混入本批运行时修复。

## 最终完整验证

完整`achieve-awakening-full01.log`7752/0，零跳过/取消（616841.1473ms）。启动完整后src/tests/tools未修改，业务46255bd与最终验证运行时代码一致；文档/资源919项0失败，新增57专项。实施分支发布、主线合并及合并后验证另追加。

实施分支6d587c1已发布，主线合并84f258e且src/tests/tools树一致；合并后相关进行中，发布前文档/资源923项0失败。英魂最终105专项草案对当前运行时3通过/102失败（2944.7167ms），`achieve-soul-baseline02.log`，仅保留在忽略目录。

原战法空白独立诊断`tactics-layout-probe01.log`正常3/真正冷1通过，布局证据`tactics-gameplay/optimization-1793736926872`显示原生模型、数据源和实际列表均14项，四列四行、可见且尺寸正常；尚未归因图标/祖先裁剪等渲染原因，不能将列表14项等同于视觉通过。

追加实际看图：同一诊断冷截图在等待原布局/模型后已正常显示14张战法卡、3/14激活数、原图标与名字，首次空白是提前截图，没有复现稳定的运行时缺卡；后续只补验收工具页面就绪断言，不需要改战法业务。合并后2144/0（81434.9806ms），`achieve-awakening-merged01.log`；运行时与已验分支一致，文档/资源923项0失败，发布主线并核对远端。
