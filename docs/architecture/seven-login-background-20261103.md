# 七日登录后台存档保护（2026-11-03）

负责人Codex，基线0fa113b，实施分支codex/seven-login-background-20261103，业务817a949。接续[福利后台保护](welfare-background-state-20261103.md)，只补七日登录既有领取校验的存储入口，保留原注册自然日、七档奖励、补领与完成后入口移除规则。

## 复现和修复

旧版30801/30802虽独立拒绝坏SQL/pending，定时保存、退出、顶号saveAll、批量/无关事务及直接Repo写仍能用正常缓存覆盖坏领取证据。新增35项旧版1通过/34失败，日志seven-login-background-baseline.log，932.5808ms。

抽出既有assertSave，在读取前通过setModuleValidator注册sevenLogin保存守卫，分别验证真实SQL和pending；合法claimed及完整metadata照旧保存。查询先注册和检查领取记录再校验注册时间，避免错误年龄导致保存守卫缺席。没有把存储结构或奖励规则改为新格式。

专项扩展36项，含实际World.tick、Session.cleanup、顶号/切角、离线保留待保存对象、部分SQL失败精确重试、同库冷Player与错误注册年龄。初步相关138/0，补错误年龄后139/0；最终相关397/0、26330.0726ms，日志seven-login-background-related-final.log。

## 原生验收

- 新后台套件20370/20371、独立SQLite/客户端覆盖，正常4组/真正停服同库重启1组通过，seven-login-background/optimization-1793652103551，日志seven-login-background-native01.log。
- 原领取按钮真鼠标获得第1天精确奖励；坏JSON在真实顶号saveAll、26秒后台保存、11102事务、真实断线及12秒离线中保持。仅恢复隔离注入行后世界自动重试，重入及同库冷启动仍保留已领证据、余额和metadata，拒绝重复奖励。
- 原完整七日套件正常6组/真正同库重启2组通过，含全部7天逆序补领、完成后移除入口、坏领取/背包/钱包及恢复重试；seven-login-state/optimization-1793652198137，日志seven-login-background-native-regression.log。
- 新后台两张图均实际查看：第1天灰色“已领取”，原页自动选第2天且按钮灰；均含重复拒绝提示和原聊天浮钮，不称无遮挡。两套页面/资源/原分发异常均0。

完整4598/0、445164.3805ms，无取消/跳过，日志seven-login-background-full01.log；完整启动后未改运行时/测试/工具。文档本地链接26个与控制字符/diff检查通过，自建20370/20371及20180/20181已无监听。

主线合并b862b7b，运行时/测试/工具与验收分支树一致；合并后397/0、8463.8024ms，日志seven-login-background-merged.log。随后发布主线和实施分支，持续目标保持active。

全部证据位于server/data/runtime-verification。Windows/Node24.22.1，测试和浏览器共用两核affinity3、Idle。正式9000/9001、正式玩家数据、时钟和备份不动。持续目标active，合并后继续下一批充值/VIP后台保护。

下一项预审：recharge-background-probe/probe-1793652476531/report.json的三份独立内存SQLite，真实RechargeModule.onEnter后用健康pending分别遮蔽{broken/null/负VIP累计字段，flush均返回true并覆盖SQL。仅是问题复现，不是修复或原生验收；充值/VIP后台保护另分支处理。
