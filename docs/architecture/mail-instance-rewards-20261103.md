# 邮件装备实例保留（2026-11-03）

负责人Codex，基线d32bf1c，分支codex/mail-instance-rewards-20261103，业务5909056。接续active持续目标及上一轮独立SQLite预审；正式实例、玩家数据、系统时钟及备份不动。

## 复现与规则

- 原基线及当前预审的单领16004/一键16007都回成功并记status3，但带合法`weaponStren=2,value=10`的附件在背包及SQLite重开后成为无exattr普通堆叠。前批证据见[附件格式验收](mail-attachment-validation-20261103.md)。
- `ItemStack`、`addEquipItem`和原槽位系统约定带等级/属性的物品逐件独立，不能并入材料。原背包协议quantity为int32、lev为int16、exattr.value为int32、非空数组长度为int16；邮件资产val仍为uint32，不混淆两种资源范围。
- 原神兵逻辑优先读背包lev；玉石同时使用lev和属性7。邮件R16000只有exattr，不能只保存后台属性而让等级显示0。普通/神兵对应属性2、宝器对应3、玉石对应7；保留原词条、目标、说明、绑定和数量。

## 实现

- `mailItems.ts`只处理邮件的实物：先计划全部合并及独立副本、格子与编号，后一次性应用并在外层事务提交后统一通知。每件带属性的附件生成新的独立ID和独立深复制exattr，旧同款材料/培养物品与metadata保持。
- 显式lev或原等级属性归一到同一值并用于原生投影；冲突等级、不能完整表示的背包属性/说明/数量、资源伪道具携带装备属性均明确拒绝，原邮件JSON不改。普通无属性附件继续叠堆，但不能并入有等级的旧物品。
- 新增编号前分别检查独立SQL及pending武将装备ID，不用健康缓存掩盖坏SQL；不替未使用的英雄模块建档。缺失旧背包在已穿戴最大ID之上生成，field_list不是装备编号，沿用原排除规则。整批最终编号不超int32且背包不超原32767行。
- 原邮件事务继续统管钱包、背包、SQL、邮件状态/时间与无关pending。晚失败和部分SQL写失败回滚全部原奖，可原附件精确重试；没有共享修改普通addItem或其他装备玩法。

## 验证

- 最终新增96项，原d32bf1c为4通过/92失败，4059.032ms，mail-instance-baseline02.log。加载钩子仅替换测试进程的原mail.ts，未覆盖工作树。
- 含邮件附件/经济/原协议共312/0，2194.2949ms，mail-instance-focused03.log。覆盖五类装备1/3副本、同款旧培养保护、原普通叠堆、显式等级、SQL/pending坏档与编号冲突、缺背包、精确编号/数组上限、UTF-8说明与有符号词条、整批和部分SQL回滚。
- 通知断言进一步改为回调记录、回调外核验，避免业务监听器的正常异常隔离吞掉测试断言；最终相关重跑312/0，3725.8015ms，mail-instance-focused04.log。
- 完整5444/0、0跳过/取消，463830.869ms，mail-instance-full01.log；业务代码启动后未变，通知断言加强发生在该测试文件启动前，完整日志中对应案例已通过。
- 两份独立SQLite修复后源附件、10级和全部exattr真正数据库重开保持：mail-instance-probe/probe-1793669798501/report.json。

## 原客户端

- 独立20530/20531、mail-instance-rewards/optimization-1793669737398，native01正常5/真正停服同库重启1通过。原邮件行和单领鼠标获得独立未绑定10级司马懿神兵及50元宝，原4件普通神兵及7级旧神兵保持。
- 原一键在晚遇冲突等级时回滚整批，无部分物品/元宝/编号/标记；修复源SQL后原按钮完整发两件8级普通装备、两件未绑定培养玉石、完整宝器及锦囊、普通碎片、修复的6级神兵和25元宝，全部原生模型字段逐一核验。
- 新10级专属神兵通过实际20020穿戴，原背包实例及属性保持；重登及真正同库重启保留12个背包格、绑定、等级、完整属性、原邮件源/时间、已穿戴ID、metadata、575元宝及零充值进度。重复领取无奖励；页面/资源异常0。批量原奖励弹窗与冷邮件截图已实看。
- 旧附件格式套件正常5/真正同库重启1通过：mail-instance-old-attachment-native01.log，mail-attachment-validation/optimization-1793669809926。
- 旧原邮件正常3/真正冷1通过：mail-instance-old-mail-native01.log，mail-native-regression/optimization-1793669858730。
- 原经济上限native01受客户端11102重复自动保存影响：仅systemSettings.updated_at跨秒变化，经济与邮件仍保持，严格全SQL比较据此失败。工具在故障窗口暂缓原设置请求，结束后全部补发并等确认，保留完整SQL比较；native02正常5/真正冷1通过：mail-reward-bounds/optimization-1793670164291。另补原16004探针的客户端原生int64对象，最终native03正常5/真正冷1通过：mail-reward-bounds/optimization-1793670278947，本轮设置缓冲数量为0，完整原断言保持；未修改业务运行时。
- 最终8个隔离端口无监听，运行时及测试对应业务5909056；文档/资源809项0失败，mail-instance-doc-check02.log，尚待合并后回归。

环境Windows/Node24.22.1；后台测试和验收共享affinity3、Idle。原始DB、账号、报告与截图在server/data/runtime-verification本机保留。

下一批：已确认32个现有资源映射中九类别名资产到账但列表仍用负属性ID且缺奖励弹窗，见前批九份SQLite及原基线对照；完成当前验收、提交合并与远端核对后继续，目标保持active。
