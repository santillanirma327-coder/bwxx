# 冥沼每日次数来源保护计划与验收（2026-11-05）

持续目标active。分支`codex/mingzhao-quota-authority-20261105`，基线`b8dbc25`。本批接续周积分来源保护，保护每日挑战次数与剩余购买额度。

1. [x] 五份真实SQLite复现保留在`mingzhao-quota-probe/probe-1793883444878/report.json`：错误fightTimes、buyTimes、dayKey被暖缓存遮蔽，11153仍扣50元宝并覆盖原证据。初60项基线3通过/57失败，`mingzhao-quota-baseline.log`。
2. [x] 新增`mingzhaoQuotaStateValidation.ts`，检查真实SQL及pending、后台保存。日期须为真实YYYY-MM-DD；次数须为整数，保留原-1初始化标记和uint8边界，实际每日上限读取配置。日期不得回退，同日剩余buyTimes及fightTimes+buyTimes不得增加，购买只转移额度、胜利消耗额度，合法跨日可恢复额度。
3. [x] 积分来源入口统一安装完整积分/次数保存守卫，以Repo为key保留实际配置上限；后续积分只读检查不会卸掉次数保护。登录在绑定/顶号前检查，真实模块mutation、商城资格和榜单均传实际配置。错误回包使用合法uint8，真实模块进入才初始化缺失旧字段，只读检查不创建默认模块。
4. [x] 新增69专项、相关260/0，`mingzhao-quota-related02.log`。冷热SQL、pending、同日额度不可补回、后台保存、部分写失败回滚/精确重试、六种绑定及修复重试、旧字段/-1初始化、实际配置上限和后续读入口守卫保持通过。50/100/200元宝、上海午夜、回拨不补次数、metadata保留通过。
5. [x] 全仓`mingzhao-quota-full01.log`12672/0，无跳过，116026.8002ms。
6. [x] 原生`--mingzhao-quota-authority`独立21140/21141，`mingzhao-quota-native01.log`及`mingzhao-quota-authority/optimization-1793884965359`暖/冷两份report passed，errors/nativeErrors/failedRequests空。原生cp13加次数及确认鼠标遇真实SQL错误次数、错误日期、较少剩余购买额度均拒绝，不扣费、不覆盖原字节；修复后50元宝持久3挑战/2购买。真正停服同库冷启动后同角色保留550元宝/3挑战/2购买，原生100/200档后250元宝/5挑战/0购买，第四次原生按钮及伪造请求不能扣费；坏角色10006在绑定前报错、SQL保持。已实看暖拒绝、冷200元宝后5次和冷坏档登录截图。
7. [x] 原有冥沼正常6组及停服重启后6组均通过：`mingzhao-quota-gameplay01.log`，输出`mingzhao-gameplay/optimization-1793884975575`两份report passed、errors/nativeEventErrors/failedRequests空。真实连续三层获胜、条件及回合收益、凭证0/3档、榜单、三档购买/第四次拒绝、真实双录像失败及重登持久一致通过。第二轮创建新隔离角色复验玩法；旧角色的同库冷持久购买由步骤6验证。
8. [x] 文档资源自检1129项0失败，差异检查与原生工具语法检查通过。
9. [x] 实施`5ab53b2`已推送，主线合并`6bd036a`已推送，`git ls-remote`核对两个远端分支。运行时代码及工具与验收实施树一致；本流水提交仅补交付记录。

验收命令（在server目录）：

```powershell
node --test tests/shopEconomy.test.ts tests/mingzhao*.test.ts
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --mingzhao-quota-authority
node tools/runOptimizationAcceptance.cjs --mingzhao-gameplay
```

日志在忽略的`server/*.log`，SQLite/报告/截图在忽略的`server/data/runtime-verification/`。正式实例、正式数据库及系统时钟保持。本批不扩展冥沼凭证及其他字段，下一项须先审查和复现再实施。
