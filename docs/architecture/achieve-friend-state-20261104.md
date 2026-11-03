# 成就好友共享来源保护（2026-11-04）

负责人Codex，基线ea421a1，分支`codex/achieve-friend-state-20261104`。正式实例和玩家数据、系统及游戏时钟、既有备份不动；共享affinity3/Idle，浏览器串行，持续目标active。

## 真实复现与边界

四份独立SQLite `achieve-friend-state-probe/probe-1793744871415`确认friend:1中friends字符串或givenTotal字符串暖冷均仍可领取原301/304，分别发30000/80000铜钱，状态2，坏共享原文保留。日志`achieve-friend-state-preflight01.log`。初88草案17通过/71失败，1825.9467ms；实际测试文件旧版对照同88项17通过/71失败，1181.7981ms，日志`achieve-friend-state-baseline02.log`。最终113项在基线ea421a1三份原业务文件与相同源码/配置镜像对照为24通过/89失败，2865.6795ms，日志`achieve-friend-state-baseline04.log`。

共享图没有Player缓存，每次读取都查实际global_kv；增加根对象/users对象、节点对象、friends数组及非负安全整数ID、可缺失givenTotal非负安全整数约束。保留缺失整图/当前用户、缺失旧givenTotal、零/未知合法数值ID、重复/超容量历史与metadata，不新增对称关系、归属和容量规则。成就先读真实共享进度，再进行任何默认和历史刷新；好友操作在日界前验证已有图、写回前验证结果，防止坏类型在滚日和签名操作中被重写，以及合法累计再赠送溢出后发通知或留日常进度。

## 验证进度

业务`b2f4c61`。初相关157/0，补25项后113新专项及相关182/0（14109.6511ms）；扩大`achieve-friend-state-focused03.log`为3086/0，136777.6704ms。新增25项覆盖onEnter在建默认前拒绝、缺失/未知/重复/超容量历史保持、离线节点污染和累计溢出事务回滚/修复重试。

全113项旧版镜像首轮缺少原相对local-gameplay配置，模块加载失败，不能当作业务对照；补齐原配置后重新运行。新原生首轮已通过两项鼠标拒绝，随后工具误用11803的res字段（原协议为result）失败，不计通过；修正断言后重跑。新增当前自然日原好友玩法工具，使用隔离端口20840/20841，沿用搜索/申请/同意/赠送/接收/拉黑/解除原流程，改真实鼠标一键按钮及真正同库重启；不执行旧工具的改时钟命令。

新来源重跑`achieve-friend-state-native02.log`正常6项/真正同库重启1项通过，末尾NATIVE_OK；证据`achieve-friend-state/optimization-1793745574184`。三原成就按钮拒绝坏累计，301额外拒绝坏好友列表，原397项面板全零禁领；26真实秒后台、无关设置保存和签名拒绝、12秒离线保留共享原文。修复后真实鼠标精确领取101元宝500、301铜钱30000及304铜钱80000，历史、关系和装备不变，原重入和真正停服同库再启不重复；坏共享图不阻止无关角色绑定，成就和好友操作明确拒绝。304原弹窗图标、名称及8万铜钱已实看。

原好友首轮`achieve-friend-state-gameplay-native01.log`已完成申请和互赠，但第二角色正常重入时发生ERR_NETWORK_CHANGED，三项脚本资源未加载并引发eui未定义，不计通过。未改代码原样重跑`achieve-friend-state-gameplay-native02.log`正常4项/真正同库重启1项通过，末尾NATIVE_OK，证据`friend-gameplay/optimization-1793745876353`。搜索、申请、对方同意、双向即时列表、真实鼠标一键赠送/领取、双方各10点与日常各1进度、重复按钮无请求、原正常重入、拉黑双向删除/拒绝再申请和解除均通过；真正冷启动保留双方累计/日计数/精确余额且无关系复生或重复赠领。已实看互赠后1/100好友、10点、原图标/名称，以及真正冷0/100、10点和原空列表提示。

旧武阁来源`achieve-friend-state-old-attic-native01.log`正常5项/真正同库重启1项通过，末尾NATIVE_OK，证据`achieve-attic-state/optimization-1793746009603`。完整achieve-friend-state-full01.log为8579通过/0失败，585950.0667ms。

## Git交付

实施分支5506008已发布，主线合并353e357且server/src、server/tests、server/tools树一致；合并后achieve-friend-state-merged01.log为3086通过/0失败，106166.3425ms。文档/资源975项0失败，发布主线并核对远端后接续神兵槽位来源。
