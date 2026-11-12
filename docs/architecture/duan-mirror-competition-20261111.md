# 镜像段位赛独立次数与规则（2026-11-11，WIP）

起点`d9197c37`，沿用`codex/continuous-capacity-20261110`。最终目标和滚动顺序见[持续计划](continuous-plan-20261110.md)。本批完成镜像原表规则、面板及购次，完整配对、实际结算、105录像和奖励仍待接通，默认入口继续关闭，不合main。

## 实现与范围

- `duanMirrorRules`读取原`act_kfdan_data`：15段，前6段1场1胜、其后3场2胜，5免费/5可购，前5次原价均50。第15段`need_exp=999999`为原表最高段哨兵，保留原值，不把它误判成协议中实际经验。提取原晋级算法的表参数，普通22段的包装和规则不变。
- `kfLolMirror.events[eventId].competition`独立保存quota/progress/rewards，显式活动起止不随21天周期滑动。查询只读投影，上海午夜只在成功操作落盘日重置，已观察新日后回拨拒绝；购次不扣免费次数，也不提前消费购买次数。
- 共享14301/14313仅在`sys_type=2`分流，普通sys_type=1仍走原模块。真实SQL/pending来源、同日计数不可回退、未来日期、坏源/坏价、完整事务和通知失败均保护；成功持久后先确认再推原面板。没有查询或创建普通赛、战令、hero和formation存档。
- 原生隔离启动才注册普通共享路由和镜像编辑器；默认服务器/历史活动关闭策略不变。14302等尚未实现的镜像玩法继续拒绝，不能把购次面板当完整镜像可玩。

## 验证

- 首轮专项81项72通过/9失败，`continuous-20261111-mirror-quota-first.log`：最高段原999999被新配置校验误拒绝。核原表后纠正该范围，未改配置或放宽实际经验协议边界。
- 最终专项及基础规则81通过/0失败，`continuous-20261111-mirror-quota-second.log`；其中新专项16项，覆盖真实SQLite部分保存回滚/冷重试、暖SQL坏源/背景保存、pending坏钱包、日界/回拨、实际购次精确费用、来源回退、严格原协议编解码和全部15段晋级边界。
- 相关621通过/0失败/0跳过，`continuous-20261111-mirror-quota-related.log`。
- 全仓`node --test --test-reporter=tap tests/*.test.ts`14578通过/0失败/0跳过，152075.2169ms，`continuous-20261111-mirror-quota-full.log`。
- 原生`node tools/runOptimizationAcceptance.cjs --duan-mirror-native`暖3组/真停服同库冷3组通过，`continuous-20261111-mirror-quota-native-first.log`，目录`duan-mirror-native/optimization-1794379713615`。两轮沿用真实复制、三人阵法、冷取消回归，并追加原生镜像页、实际加号/50元宝确认：6000→5950→5900，5免费保持，购次1→2、已购未用1→2，冷面板7/5和可购3。普通存档、hero/next_id和formation保持，原生异常及资源失败均0；暖50报价和冷7/5页面两张关键截图已实际查看。

下一批：独立镜像真实单队配对、准备快照、一次计次与事务结算，再接14318和105只读历史。单场原奖励用途仍未确证，按原取证记录另行补证或明确本地重建政策。
