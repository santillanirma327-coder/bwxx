# 成就战法激活来源保护（2026-11-04）

负责人Codex，基线dad0744，分支`codex/achieve-tactics-state-20261104`，业务2723d63。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现与实现边界

前批两轮八份SQLite `achieve-tactics-probe/probe-1793734166555`、`probe-1793734298889`确认tactics坏JSON及activated字符串1暖冷5401仍发8000900物品2个，冷坏JSON被默认空对象覆盖。正式83专项旧版3通过/80失败（1312.3332ms），日志`achieve-tactics-baseline02.log`。

新增tacticsProgressValidation，只约束已有根对象、存在的activated对象及标记必须数字0或1；缺失旧字段、未知ID及metadata保留。getTacticsSave在默认前读取实际SQL/pending并安装自有Repo保存守卫，成就刷新/预览和战法槽位历史观察在副作用前校验真实来源。后台、断线、附带事务及直接Repo保存不能用健康缓存覆盖坏SQL。

战法参与基础武将属性和角色包，LoginModule在角色绑定/顶号前检查实际候选Player，坏冷档明确拒绝10006/10007，修复后原协议可重试。穿戴、图鉴等其他字段没有在本批扩大限制，需独立复现后处理。

## 回归与原客户端闭环

最终新增91专项（83正式基线及6登录、2槽位观察），扩大相关2299/0（137113.9811ms），日志`achieve-tactics-focused01.log`。完整回归单独收齐后追加，不把相关数当作完整通过。

从server运行`node tools/runOptimizationAcceptance.cjs --achieve-tactics-state`，使用独立20700/20701和新SQLite；正常5组/真正同库重启1组通过，页面/资源/原生派发错误0，日志`achieve-tactics-native01.log`，目录`achieve-tactics-state/optimization-1793735094351`。

原101/5401/5501按钮真实鼠标拒绝坏源，397项面板均零进度；实际第二客户端顶号拒绝、26秒后台、成功设置事务、拥有者断线及12秒离线不覆盖坏原文。只修复注入行后原按钮精确发500元宝及战法令2+5个，保留强化装备、付费、metadata与来源历史；原重登、真正停服同库重启后坏源明确拒绝，修复进入保持全奖已领并拒重。5401完整2个战法令弹窗已实看。

原战法玩法验收改为隔离20710/20711与`tactics-gameplay`目录，并接入真正停服同库重启；命令`node tools/runOptimizationAcceptance.cjs --tactics-gameplay`。正常3组/真正冷1组通过，日志`achieve-tactics-gameplay-native01.log`，目录`tactics-gameplay/optimization-1793735313315`。按原配置激活消耗30战法石、两个槽位共扣1500元宝且重复不扣；穿戴、适配拒绝、跨武将转移、卸下、图鉴战力及冷后精确钱包/背包/槽位/标记保持。冷主面板截图已实看，原界面卡片区域为空，故本记录不把该截图解释为卡片视觉完整性通过；协议列表、原模型和全部上述业务断言通过。

旧编队来源正常5组/真正冷1组通过，日志`achieve-tactics-old-formation-native01.log`，目录`achieve-formation-state/optimization-1793735425778`。

## 下一批独立预审

四份SQLite `achieve-awakening-probe/probe-1793735615260`确认hero.wake_lev字符串1/负1在暖/冷4601仍发1000080物品5个，领取标记持久为2，原损坏hero行保留。日志`achieve-awakening-preflight01.log`。下一批仅按真实消费语义补觉醒来源边界及旧档兼容，先补独立对照，验证实际培养/战斗和原生冷恢复。

原日志、数据库、截图和探针保留在忽略目录`server/data/runtime-verification`，不提交运行数据。

## 最终完整验证

完整`achieve-tactics-full01.log`7695/0，零取消/跳过（476970.2611ms）；从2723d63开始全量后src/tests/tools运行时代码保持，完整结果适用于本批业务。文档/资源912项0失败。觉醒草案55项旧版3通过/52失败（1135.6433ms），仅在忽略目录，不混入本批全量；下一批正式新增时补齐pending字符串对照。

实施分支0bb43b8已发布，主线合并befa371，src/tests/tools树与实施分支一致；合并后扩大相关2935/0（142018.7392ms），日志`achieve-tactics-merged01.log`。入口补齐后文档/资源916项0失败，完整7695/0适用于相同运行时代码；随后发布主线并核对远端。继续觉醒来源批及已记原战法卡片显示问题。
