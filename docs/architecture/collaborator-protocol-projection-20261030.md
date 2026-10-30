# 协作者协议字段与旧武将投影复核（2026-10-30）

基线main 9df342a，分支codex/collaborator-protocol-projection-20261030。协作者远端1567ab7包含fb88e9b英雄投影与1567ab7协议字段补全；共同基线6e70e91。按主线实际差异逐项复现并采纳适用部分，保留来源，不整体合入其中尚未开放的warlords/其他活动或immutable静态缓存候选；擂台浅格式迁移另批。

旧武将缺少rune_id时直接透传undefined，缺soul_list亦然；玉石exattr里null类型会触发网关补字段。现在只修下发投影：缺兵符为0、缺魂石列表为空，数字字符串兼容为兵符编号；超出int32、负数、小数及非有限值投影为0，真实有效编号保留。玉石仅过滤不能合法作为正int16属性类型的条目，不回写玩家存档；健康列表保持原引用，只复制有坏项的装备。有效属性、装备顺序、战力及其他武将投影不变。相比候选补充int16/int32边界，避免“有字段但编码越界”。

游历30201查询的事件字段为finish_time，30204刷新却要求accept_time。原来共享listPayload恒发finish_time，刷新包忙碌任务时间被默认成0。现在按协议分别选字段，30204保留真实accept_time；下一次30201仍返回真实finish_time。不动已有免费/券/30元宝策略、派遣计时、扣费事务或忙碌事件。

命格20042失败也必须带new_lev，原fail仅对20065补该字段。现在两个协议均完整；没有武将/装备时为0，已满级/无材料/未成功升级时回显实际当前等级，不把已有等级说成0。只改响应和参数传递，不改变强化经济或成功路径。

8项主线真实配置/协议/SQLite回归在旧代码7失败、1通过，证据collaborator-protocol-projection-baseline.log。保留的通过项证明游历缺资金及部分SQL失败本已有完整失败包与回滚；不把它当新增修复。最终8/0、0跳过、0.426秒，覆盖缺兵符/魂石、32旧英雄真实投影及存档不变、玉石坏类型/引用/顺序、编码范围、两种游历时间及忙碌事件、已有失败事务、命格无英雄/空槽/真实2级材料不足。实际schema编码同时收集onMissing并解码校验，没有“只在成功时才断言”的空通过或挑选最少缺字段请求。

完整3000/0、0跳过、73.399秒，collaborator-protocol-projection-full-tests.log；相关英雄/命格/游历258/0、5.477秒，collaborator-protocol-projection-related-tests.log。正式端口、库、时钟及备份不动，长期稳定性仍暂缓。

原生`node tools/runOptimizationAcceptance.cjs --protocol-projection`使用19890/19891与独立库，正常3/真正停服同库重启3通过、页面/资源错误0。原生HeroCtrl查询并解码六名旧英雄，坏玉石仅从wire过滤，原存档逐字结构不变；原命格强化发送函数回失败且new_lev为2；真实游历刷新按钮免费刷新一次，30204忙碌任务accept_time与30201真实finish_time均核实，钱包不变，冷后刷新次数/忙碌时间/旧英雄持久状态相同。服务端日志对20000/20042/30201/30204无补字段警告。首轮脚本把客户端映射后的runeId误写成wire名rune_id，未通过部分不计最终证据。

最终证据collaborator-protocol-projection-native-release.log为NATIVE_OK，目录server/data/runtime-verification/collaborator-protocol-projection/optimization-1793362368439，正常protocol-projection-browser-1793362369498、冷protocol-projection-browser-1793362377642。已实看正常武将列表及冷游历忙碌行，六名武将和完整事件列表正常，19890/19891已实际绑定探测释放。游历客户端刷新成功会再查30201，本批不把日志字段完整性声称为未经测量的性能提升。

补充视觉检查时发现初次截图只显示未派遣行，工具现将原生列表滚到忙碌任务并限制在可滚动范围，按外层Scroller的可见边界核对整行，而非用已平移的viewport内容原点当屏幕边界。未为截图改玩家事件或客户端业务；最终已实看忙碌行00:59:48倒计时和原加速按钮，原生正常3/冷3重新全部通过。

发布：业务06b177b、合并064a57f；保留Co-authored-by dsh-migrate来源署名，提交和合并前协作者仍1567ab7。合并针对性8/0、0.557秒；运行时代码与最终完整及原生验收版本一致。发布后核对主线与工作分支远端引用。
