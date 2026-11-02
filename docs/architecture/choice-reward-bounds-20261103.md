# 自选礼包奖励上限（2026-11-03）

负责人Codex，基线de1ac42，实施分支codex/choice-reward-bounds-20261103。接续经济后台保存保护；正式实例、玩家数据、系统时钟和备份保持。

## 复现与实现

- 独立SQLite：choice-reward-probe/probe-1793658592234/report.json。铜钱4294967295时，原2000123初级材料自选箱选4号2500000铜钱，17037返回res1，箱子从2扣至1，SQL铜钱4297467295。
- 新144项旧版3通过/141失败（1003.0811ms），choice-reward-bounds-baseline.log；覆盖10种原材料箱/袋、70个真实资源选项各单次/批量，保留原非资源选择和未变化旧高余额/经验的对照。
- 复用assertEconomicRewardState，在原choose事务内、消耗前快照钱包，全部原奖励后及任何通知前检查最终状态；溢出回滚源箱、钱包、SQL、角色及无关pending，沿原17037回res0。原选项、数量、条件与原奖励保持，不截断发奖。
- 与giftSelection和giftSelectionState原有用例首轮182/0（2622.8819ms），choice-reward-bounds-fixed01.log；两种真实箱/袋覆盖部分SQL写后失败、精确重试和冷Player恢复。

## 验证进度

- 完整4999/0（468558.1793ms），choice-reward-bounds-full01.log；最终相关930/0（31192.5873ms），choice-reward-bounds-related-final.log；运行时和144项在完整启动后未再改。
- 新原生20440/20441专库及客户端覆盖，保留原碎片/阵营武器真鼠标选择和完整实例；材料原checkbox/确认满额拒绝、26秒后台保持，真实消费5000000后完整原奖精确到uint32，再验重入与真正停服同库冷恢复。

证据均在server/data/runtime-verification。Windows/Node24.22.1，测试/浏览器共享affinity3、Idle；业务42f3ca1，主线合并43369ef且树一致；合并后930/0（19331.7636ms），choice-reward-bounds-merged.log；文档/资源782项0失败，持续目标active。

## 原客户端证据

- 新原生正常7组/真正冷1组通过，choice-reward-bounds/optimization-1793658816776，choice-reward-bounds-native01.log；源材料箱满额确认后保留两箱且无奖励/背包/角色成功推包，26秒后台保持。真实GM扣5000000后原两箱全部5000000铜钱精确到4294967295，未生成资源伪道具。原碎片和阵营武器真鼠标保持，原强化实例ID/等级/metadata完全不变。页面、资源、分发异常均0。
- 实看满额拒绝图与真正冷启动背包图：原铜钱显示“大于42亿”，原材料列表和checkbox保留，聊天浮钮正常。满额沿原通道提示“系统繁忙，请稍后尝试”；本批不扩展客户端协议。
- 原自选旧套件正常6/真正冷1通过，gift-selection/optimization-1793659144074，choice-reward-bounds-old-regression02.log。首轮仅systemSettings二次显示缩放保存造成updated_at变化，旧验收补启动3秒等待后完整通过，原全SQL/通知断言未放松；失败日志仍保留。
- 下一批七日登录30802与在线礼包30111已用两份独立SQLite复现满额元宝仍返回成功并写4294967495/4294967345，原领取记录一并写入；见login-online-reward-probe/probe-1793659082571/report.json，尚未改这两条运行时。

20440/20441与20200/20201已无监听，提交前fetch主线仍de1ac42；发布主线及实施分支后核对远端引用。
