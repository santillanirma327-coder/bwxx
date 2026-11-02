# 七日登录与在线礼包奖励上限（2026-11-03）

负责人Codex，基线6050567，实施分支codex/login-online-reward-bounds-20261103。接续自选礼包奖励上限；正式9000/9001、玩家数据、时钟和备份保持。

## 复现及实现

- 两份独立SQLite：login-online-reward-probe/probe-1793659082571/report.json，原七日第1天和在线第1档在元宝4294967295时返回res1，SQL分别写4294967495/4294967345，同时写领取记录。
- 新46项旧版21通过/25失败（749.592ms），login-online-reward-bounds-baseline.log；真实七天/十二档逐项资源及物品奖，保持未变化旧高余额和经验int64。
- 两模块各在原事务发奖前快照wallet，完整发奖后、标记和通知之前复用assertEconomicRewardState。超限回滚源领奖标记、全部原奖、SQL、角色与无关pending；不改七日UTC+8年龄/可补领/无顺序，在线累计连接秒数/原档位顺序及离线规则。
- 首轮相关494/0（8487.2946ms），login-online-reward-bounds-fixed01.log。原全部奖励、两条部分SQL失败精确重试、别名合计和冷Player保持通过。

## 验证进度

- 完整5045/0（675131.454ms），login-online-reward-bounds-full01.log；启动后运行时与46项测试未改。
- 七日20450/20451专库原按钮满额拒绝/26秒后台，消费200后完整第1天原奖，另角色逆序真鼠标领完原七天；在线20460/20461专库原格子满额拒绝/26秒后台，消费350后逐格真鼠标领完十二档，分别真正停服同库重启。

证据均在server/data/runtime-verification，Windows/Node24.22.1，测试与浏览器共享affinity3、Idle。业务1520aed，主线合并74d4d4e且树一致；合并后1101/0（24093.9753ms），login-online-reward-bounds-merged.log；文档/资源785项0失败；持续目标active。

## 原客户端验收

- 新七日正常7/真正冷2通过，seven-login-reward-bounds/optimization-1793659653406，seven-login-reward-bounds-native01.log；新在线正常3/真正冷1通过，online-gift-reward-bounds/optimization-1793659967515，online-gift-reward-bounds-native02.log。原按钮和格子均实际鼠标点击，满额没有标记或提前奖励/背包/角色推包，26秒后台状态保持。消费200/350后完整第1天/全部十二档精确到uint32，所有物品、领取记录和metadata精确恢复，重复拒绝。
- 七日新角色未来天禁用，另角色七天逆序原奖全部完成；冷启动第1天灰已领和完成入口删除正常。在线原十二格和倒计时、完成入口删除、铜钱500000和元宝4294967295保持。页面、资源和分发异常均0。
- 实看七日及在线的满额拒绝和真正冷截图：七日显示资源上限提示，在线沿原通道提示保存失败；原奖励/原按钮和聊天浮钮保留。
- 在线native01十二档已完成，但新报告包含GM10110带BigInt字段导致JSON保存失败，原输出保留；终止仅此验收工具进程，隔离runner自行关闭服务。工具补BigInt转字符串后native02从新库完整通过，业务/断言不变。
- 七日旧套件正常6/真正冷2通过，seven-login-state/optimization-1793660003016，login-online-reward-bounds-seven-regression.log。最终相关1101/0（67682.4434ms），login-online-reward-bounds-related-final.log。

原在线旧套件正常2/真正冷1通过，online-gift-boundaries/optimization-1793660137067，login-online-reward-bounds-online-regression.log。四组专用端口均无监听；提交前fetch主线仍6050567。
