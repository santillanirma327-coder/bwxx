# 福利后台存档保护（2026-11-03）

负责人Codex，基线0d53318，分支codex/welfare-fund-boundaries-20261103，业务e4ded6b。沿[持续计划](continuous-development-20261029.md)审查福利默认建档、月卡及基金边界时，确认请求级坏档拒绝没有覆盖后台写入。本批仅接入既有福利校验到Repo保存守卫，不改商品、奖励、限购或周期规则。

## 问题与修复

原assertWelfareState会分别验证SQL和pending，领奖/购买/登录可拒绝坏记录。但健康的福利缓存已经存在时，定时flush、saveAll、退出、顶号、无关事务及批量写入直接进入Repo，能把坏JSON/null/数组或非法字段覆盖。非法pending同样可以被保存。

在任何SQL读取之前注册repo.setModuleValidator('welfare', assertWelfareSave)。沿用既有Repo保存机制，分别验证真实SQL和待写入值；回调不持有玩家、会话或时间，允许既有缺字段旧档与metadata。合法记录不被额外重算，失败保留dirty供修复后重试。存储层独立守卫也保护同库冷Player和非福利业务附带保存。

## 回归与原生

- 新专项最初33项在旧版1通过/32失败，日志welfare-background-baseline.log；修复后扩至36/0，welfare-background-focused02.log。
- 36项覆盖5类坏SQL×5入口、5类坏pending、真正Session.cleanup与World.tick、顶号/切角、批量事务原子回滚、部分SQL失败重试及旧档/metadata。
- 最终相关396/0，13087.4745ms，日志welfare-background-related-final.log；初轮相关326/0。
- 隔离20360/20361原客户端正常4组、真正停服同库重启1组通过，目录welfare-background/optimization-1793651433787，日志welfare-background-native02.log。真实购买81、真鼠标月卡领取和12304原请求发精确奖励；坏SQL在顶号saveAll、26秒实际后台保存、11102事务、真实断线及12秒离线后仍保留；只恢复验收注入行后世界自动重试，原基金/月卡已领标记与精确余额一致。
- 既有元宝商品原生正常4组/真正同库重启2组通过，目录gold-products/optimization-1793651591133，日志welfare-background-gold-regression.log。
- 两张月卡已领图均实际查看；正常重入图含“今日奖励已领取”拒重提示，冷图无该提示；原聊天浮钮仍在。页面、资源及原分发异常均0。初轮native01因验收总账只接受item而不接受原gold描述失败，修正验收工具后重新全流程通过，不计初轮通过。

完整4562/0，426657.8214ms，日志welfare-background-full01.log（包含上一批定位补测2项与本批36项）；无取消/跳过。完整结束后未再改运行时/测试/工具。文档本地链接26个已核，控制字符与diff检查通过；自建20360/20361、20240/20241已无监听。

主线合并296ee6a，运行时/测试/工具与验收分支树一致，合并后相关396/0、8011.0024ms，日志welfare-background-merged.log。主线和实施分支随后发布，持续目标不结束。

全部输出位于server/data/runtime-verification。Windows/Node24.22.1，测试与浏览器共用affinity3、Idle。正式9000/9001、正式玩家数据、既有备份和系统时钟均未动。持续目标active，发布后继续相邻七日登录领取记录的后台写入审查；该路径当前尚未加保存守卫，先复现后决定修复，不预称已验证。
