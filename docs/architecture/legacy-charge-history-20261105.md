# 旧登录领取记录迁移来源与滚动计划（2026-11-05）

负责人Codex，分支`codex/legacy-charge-history-20261105`，基线`d2ba48c`，业务`1f007d4`。持续目标active，完成本批继续下一处有证据的问题；正式实例、存档、备份、时钟保持。

1. [x] 五份SQLite区分坏days暖冷已受保护、健康冷读正确继承login.his，而暖缓存遗漏SQL已领100001后充值仍迁移空his，19103再次发250进阶丹；后台flush也抹去旧his。`legacy-login-charge-probe/probe-1793821798544/report.json`。
2. [x] 初28项旧版21通过/7失败（667.6004ms），`legacy-charge-history-baseline01.log`；查询已是零天安全投影不误报，真实支付及五种后台丢历史为本批缺口。
3. [x] 旧login按原结构/int32/日期校验，旧天数/最后日/已领ID不可回退；复用充值SQL/pending、后台复合守卫、合格充值和绑定/顶号前保护。仅首次建立charge继承旧领取记录，后续周期不重新导入旧his，不把旧登录天数当充值证据。
4. [x] 新66专项，扩大11文件1231/0（3878.4495ms），`legacy-charge-history-related02.log`，包含六种最后注册、五种后台、真实绑定/顶号、首次迁移部分写回回滚及重试、已存在周期2不重新导入、旧缺字段/重复未知记录只读兼容。
5. [x] 完整12070/0、无跳过（464811.3065ms），`legacy-charge-history-full01.log`，对应1f007d4。新原生正常5组/真正停服同库冷1组，`legacy-charge-history/optimization-1793824957544`，两份report均passed且errors/nativeErrors空；250进阶丹/20万铜钱/10万经验、冷坏历史拒绝与冷358元宝截图已实看。
6. [x] 旧累计充值原生6组/同库冷1组复验通过，`legacy-old-charge-native01.log`与`charge-authority/optimization-1793825135142`；两份report均passed且errors/nativeErrors空，冷`cold-native-product2-same-day.png`358元宝截图已实看。
7. [x] 实施411c0ee已推分支；主线合并58ac528，运行时树与实施一致，合并后11文件1231/0（12320.7062ms），`legacy-charge-history-merge01.log`；四入口已同步。远端发布以随后提交和ls-remote核对为准。
8. [ ] 下一批周末礼包：七份SQLite已复现暖SQL同日已领ids及未来日期被19012/后台写回覆盖，坏日期31501仍显示健康缓存。`weekend-authority-probe/probe-1793825054937/report.json`；初42项25通过/17失败（678.2439ms），`weekend-authority-baseline01.log`。尚未修复；保持原周六/日/一规则，当前自然周四的原生采用真实冲级按钮验共享存档保护，不改时钟。

原合格支付门槛、日一次、跨轮规则、产品和奖励数量保持。原始SQLite/日志/截图均在本机忽略目录`server/data/runtime-verification/`。

原生native01实际拒绝旧缓存充值、查询与顶号成功，原模拟充值saveAll把全部模块标dirty，随后11102设置保存也因旧history来源不全拒绝。工具误期望设置成功，整轮不计通过；native02按真实res0核对SQL仍原样，继续修复/迁移与冷验收，未放宽业务保存。
