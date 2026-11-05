# 商城购买资格计划与验收（2026-11-05）

持续目标active。分支`codex/shop-qualification-20261105`，基线`6434bcf`。本批修复普通商城12100列表与12101购买条件；持续推进后续有证据的缺口。

1. [x] 核对真实配置：1701001..1701008门槛0，1701009..1701014门槛30000，1701015..1701020门槛40000，1701021..1701026门槛50000。首轮测试错把1701009当作0门槛商品，已改为1701001并保留1701009初始拒绝断言。
2. [x] 商城启用严格条件检查。未实现的正数跨服段位、战力、境界及未知条件不再默认通过；跨服段位0仍无门槛。严格模式拒绝损坏描述符、非条件混入、缺失/非法数值和非法星期列表，其他调用方继续原默认模式。
3. [x] 冥沼周积分只读检查当前上海周起点与安全非负整数积分；旧周不再满足资格，不创建冥沼默认存档，不迁周或改分。周一零点、缺失/错误积分、真实限购与拒绝不扣款/不发奖/重登一致已测试。当前检查使用Player.read，完整冥沼自身SQL/pending来源保护尚不属于本批，后续单独审查缓存与持久状态差异。
4. [x] 原生验收发现check_cond=0时货架按钮仍能点击。客户端普通商城商品统一按服务端check_cond禁用并显示资格提示，购买处理器也拒绝已知不合格商品；保留原售罄与限购交互。可重跑`node tools/patch_shop_qualification_client.js`，同时维护正式源码与仓库验收bundle；不改正式运行实例。
5. [x] `server/shop-qualification-related.log`相关141/0。初次全仓`server/shop-qualification-full.log`12553/0、无跳过，119164.1936ms；客户端补丁后最终全仓另记下方。
6. [x] `node tools/runOptimizationAcceptance.cjs --shop-qualification`在21110/21111、独立数据库执行原生暖运行与同库停服冷启动。`shop-qualification-native04.log`与`shop-qualification/optimization-1793882055050`两份report passed，errors/failedRequests空。0分真实货架按钮禁用，3万分原商品价签及确认按钮实际鼠标购买精确扣1500幽冥果、发1个9104001破军兽符碎片；暖累计1、冷累计2。伪造3万/4万分商品与正数段位购买均不改变SQL钱包、背包和限购，不发17021。已查看0分禁用及冷购买完整奖励截图。前三轮原生失败均保留，未计通过。
7. [x] 最终`shop-qualification-full-final.log`12553/0、无跳过，153581.9999ms。`shop-qualification-native05.log`与`shop-qualification/optimization-1793882326055`再次暖/冷完整通过，两份report passed且errors/failedRequests空。文档资源自检1114项0失败，`git diff --check`通过，客户端源码及补丁语法检查通过。
8. [x] 实施`0c900f9`已推送，主线合并`d17ef93`已推送。`git ls-remote`已核对两个远端分支，工作树干净；主线与实施提交运行时树一致。后续流水提交仅补此发布记录。

运行日志忽略在`server/*.log`；独立SQLite、截图与报告忽略在`server/data/runtime-verification/shop-qualification/`。验收保持服务器与系统自然时间，不操作正式账号和正式数据库。

下一步审查：冥沼积分资格是否会被旧暖缓存遮蔽真实SQL变更；先复现，再按实际来源语义修复，避免凭空调整积分规则。
