# 普通消耗品与随机礼包持久保护（2026-11-03）

负责人Codex，基线e8a80bb，分支codex/consumable-durable-state-20261103。按持续计划接续普通17008资源包、固定礼包及随机礼包，不改原奖励、抽取策略或正式实例。

## 复现与实现

- 四份独立SQLite见consumable-state-probe/probe-1793660684864/report.json：原随机链用缓存覆盖坏randomGifts、冷读坏JSON重新生成种子、铜钱包覆盖坏wallet，计略满额仍扣箱并写4294967883。
- 普通使用原事务先验证wallet/bag，完整发奖后复用assertEconomicRewardState，越界完整回滚源物品、资源、随机游标、无关pending、角色和通知。沿用经验int64及未变化旧高余额约定。
- 随机链抽出原version1、64位hex seed及非负安全draws校验；读取前安装Repo保存守卫，独立校验SQL和pending。后续后台、退出、saveAll、其他事务及直接Repo保存同样拒绝坏证据，修复注入行后可精确重试。固定礼包不检查无关随机历史。
- 17008路由先peek或独立SQL读取，避免冷请求在事务外填充真实bag缓存；非普通道具仍取回原活实例。合法metadata、HMAC流、抽取预算、完整原奖和强化实例保持。

## 测试记录

- 最终91项对旧基线8通过/83失败，2489.6587ms，consumable-durable-state-final-baseline.log；用Node模块加载钩子读取git原源码，未覆盖当前修改。初版79项包含两项种子未命中资源的测试设计问题，不以其失败数作为最终复现统计。
- 修复及扩展后相关227/0（4440.1599ms），consumable-durable-state-fixed04.log；扩大870/0（29312.4021ms），consumable-durable-state-focused01.log。包含坏SQL/JSON、warm/cold、坏pending、首次拒绝后saveAll守卫、部分SQL回滚及三类真实随机资源满额同draw重试。
- 完整5136/0（558498.8329ms），consumable-durable-state-full01.log；运行时和91项测试自启动后未改，0跳过/取消。

## 原客户端验收

- 新20470/20471专库正常5/真正同库重启1通过：consumable-durable-state/optimization-1793661628507，consumable-durable-state-native03.log。九组warm坏SQL无写入/奖励；cold坏random不造种子；原使用按钮及批量确认均真鼠标。
- 铜钱100000、完整橙装四部位及随机原候选精确到账，保护10级剑；计略满额拒绝后26秒不动，实际消费原奖数额后同draw完整奖到4294967295。
- 坏random SQL后GM增加13元宝保留pending，真实断线及26秒离线后台不能覆盖；仅恢复注入行后自动精确落盘100013元宝、原draws2与所有metadata。停服同库启动后原生背包ID/数量/等级及耗尽拒重一致，seed不入包。
- 原随机套件正常7/真正同库重启1通过：random-gift/optimization-1793661718870，consumable-durable-state-random-regression01.log。原普通套件正常6/真正冷1通过：bag-consumables/optimization-1793661831592，consumable-durable-state-bag-regression01.log。两旧工具新增冷模式和runner注册，原正常断言保留。
- 三套页面、资源及分发异常0；实看新满额拒绝沿原通道“系统繁忙”，真正冷背包显示剩余2/2/2箱、元宝100013及聊天浮钮。既有缺失图标/头像的占位显示保持，本批不补造资源。
- native01仅心跳10010混入严格包序，工具单独过滤心跳；native02随机批量框确认被入场动画阻挡，截图确认后给真鼠标按钮加500ms稳定等待，native03新库完整通过。运行时及经济断言未为工具失败放松。

全部本机证据在server/data/runtime-verification，Windows/Node24.22.1，共享两核affinity3、Idle。三套隔离端口已无监听；文档/资源792项0失败。正式9000/9001、玩家数据、系统时钟与备份不动，长期稳定性暂缓；持续目标active。业务62c2037；主线合并ee6c156，运行时/测试/工具树一致；合并后870/0（15502.776ms），consumable-durable-state-merged.log。主线及实施分支发布，远端引用另行核实。
