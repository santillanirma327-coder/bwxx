# 冥沼积分来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-score-authority-20261105`，基线`624ecab`。本批保护冥沼周次/积分的真实来源，接续商城资格修复。

1. [x] 初42项基线2通过/40失败，`mingzhao-score-baseline.log`。暖缓存掩盖损坏JSON/错误积分与周次仍可购买；合法SQL较高积分/较新周次可被旧缓存覆盖，最终分数可溢出11150的int32。
2. [x] 新增独立来源校验，读取真实SQL及pending，注册后台保存校验。显式错误根结构、非数值/负数/小数/越界周次与积分拒绝；同周积分和周次不能回退。合法较新周可以归零积分，缺失旧字段及metadata保留，不创建缺失模块。
3. [x] `getMingzhaoSave`在默认/数值转换前校验，商城资格只读验证真实来源，登录10006/10007在绑定/顶号前拒绝坏档，刷新榜单排除坏来源。缺失旧周次在真实模块进入时按0迁移，永久通关及布阵不清。
4. [x] 扩展至50专项，相关191/0，`mingzhao-score-related03.log`。冷热SQL与pending、不可回退、最大int32与最终溢出事务回滚、部分SQL失败精确重试、六种绑定/顶号及修复重试、旧字段和周一归零、榜单坏来源隔离通过。首轮相关181/2失败为冷坏JSON/null无缓存时没有写回mingzhao，不能要求无关保存失败；测试明确加入后来默认覆盖尝试后183/0，再扩为191/0。
5. [x] 全仓`mingzhao-score-full01.log`12603/0、无跳过，137150.8922ms。
6. [x] 原生`--mingzhao-score-authority`独立21120/21121，`mingzhao-score-native01.log`与`mingzhao-score-authority/optimization-1793883126466`两份report passed，errors/failedRequests空。已打开且可购的原生1701009价签/确认鼠标遇真实SQL字符串积分仍安全拒绝，幽冥果6000不动、不发碎片，坏SQL字节完全保留；原始修复后同按钮精确扣1500果、发1个9104001碎片。真正停服、同库冷启动后好角色再买累计2，坏角色10006在绑定前明确报错，坏SQL保持。已查看暖拒绝货架与冷登录报错截图。自然时间运行，无GM改时钟。
7. [x] 原冥沼`mingzhao-score-gameplay03.log`与`mingzhao-gameplay/optimization-1793883955530`正常6组/停服重启后6组通过，两份report passed、errors/nativeEventErrors/failedRequests空。真实连续三层获胜、条件及回合积分、3凭证经验、0/3档各300幽冥果、50/100/200元宝购次、第四次拒绝、榜单及最高层真败/重登一致通过。已查看完整胜利积分454及0档已领凭证截图。第二轮创建新隔离角色复验原玩法，不冒称旧角色同库冷可玩性证据；旧角色累计1→2已由步骤6验证。
8. [x] 文档资源自检1121项0失败，`git diff --check`通过。原玩法native01/02的6组业务均通过但音频ERR_ABORTED使整轮失败，保留原报告不计通过；关闭页面中止请求单独记录，引擎取消音频只有在同一服务独立完整HTTP读取200、audio类型、非空正文后才登记为已核实取消。实际597e59fc.m4a完整511403字节，其他资源失败继续严格拒绝。最终native03完整通过。
9. [x] 实施`e2ec0a8`已推送，主线合并`e9e26cf`已推送，`git ls-remote`核对两个远端分支。运行时代码及工具与实施树一致；后续流水提交仅补本记录。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-score-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，原生SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式存档和系统时钟保持。

本批不扩展冥沼其他字段的语义校验。下一步次数来源已有五份SQLite复现：`mingzhao-quota-probe/probe-1793883444878/report.json`，真实SQL错误fightTimes/buyTimes/日期被暖缓存遮蔽，11153仍扣50元宝、成功回包并覆盖成正常数据。`mingzhao-quota-baseline.log`60项3通过/57失败；测试和纯校验草稿保留在同一忽略目录，尚未接入生产代码。
