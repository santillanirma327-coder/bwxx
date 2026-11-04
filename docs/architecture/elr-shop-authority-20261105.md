# 幻境商店来源与原子结算滚动计划（2026-11-05）

负责人Codex，分支`codex/elr-shop-authority-20261105`，基线`ae9438a`，业务`bdaa93a`，原生截图发现余额延迟后以`8fcf544`调整已提交事务后的通知顺序。持续目标active，完成本批继续下一处有证据的问题；正式实例、存档、备份和时钟保持。

1. [x] 七份SQLite `elr-shop-probe/probe-1793829142514/report.json` 确认暖SQL已买5仍20613买10进阶丹并覆盖到1；暖/冷坏money和shop计数发奖，坏shop变为字符串bad1；部分保存失败前已成功回包，冷背包0。
2. [x] 初21项1通过/20失败（1834.0504ms），`elr-shop-baseline01.log`；健康冷已买5正确拒绝。
3. [x] 自身SQL/pending、层数/卦币/已买次数类型、原已买不可回退，查询独立投影，20613扣卦币/限购/背包与通知原子结算，后台及绑定/顶号前保护。旧可选字段/未知安全商店ID、合法层数重置及原三档价格/数量/层数/限购保持。成功后先推余额再回20613，让原客户端按最新卦币刷新商店。
4. [x] 新79专项，扩大8文件378/0，初7561.9294ms，通知顺序修复后30916.5274ms，`elr-shop-related01/02.log`。部分SQL写后抛错、背包uint32溢出、拒绝无默认写入、真实绑定/顶号、三档原规则和重置保留购买历史已验证。原综合活动MemRepo假玩家缺真实repo，改幻境块为真实SQLite；首次迁移测试循环拿旧SQL快照导致自循环，工具局部中止后改为每次读取当前eyes，target03共22/0。业务bdaa93a完整12311/0、无跳过（663326.8698ms），`elr-shop-full01.log`；最终8fcf544完整12311/0、无跳过（508376.3336ms），`elr-shop-full02.log`。
5. [x] 当前自然日期最终新原生5组/同库冷1组通过，`elr-shop-native03.log`及`elr-shop-authority/optimization-1793831316210`，两份report均passed且errors/nativeErrors空。真实货架价签+确认按钮，第一档100卦币/10进阶丹、第三档500卦币/原2个2000065、冷第二档200卦币/20龙魂，钱包/背包/购买计数独立精确核数；新原生断言cp11等于实际SQL余额，900与冷700图已实看。坏卦币冷拒绝图已实看。native01误断言登录20601不初始化旧shop默认，整轮不计；native02业务通过但截图发现余额延迟，修复后native03再次通过。旧速战5组/冷1组复验通过，`elr-old-quick-native01.log`与`quick-authority/optimization-1793831070691`，report均passed且errors/nativeErrors空，冷110元宝次数5截图已实看。
6. [x] 实施4044d69已推；主线合并7541c75且运行时树一致，合并后8文件378/0（7614.4395ms），`elr-shop-merge01.log`。四入口已同步，远端发布以随后提交和ls-remote核对为准。
7. [ ] 下一批幻境通层：五份SQLite `elr-gate-probe/probe-1793830941262/report.json` 已确认20605通层奖励在elr/bag保存失败前res1，冷背包0；坏total仍发10进阶丹，坏award_sel抛错后层数仍被后续flush写入。初15项0通过/15失败（653.7128ms），`elr-gate-baseline01.log`。健康原操作也尚未同步落盘，故成功durable对照亦失败。尚未实施下一批。

原始SQLite/日志/截图均留在本机忽略目录`server/data/runtime-verification/`。
