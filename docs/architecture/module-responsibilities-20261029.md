# 大型模块职责整理

负责人Codex，分支 `codex/module-responsibilities-20261029`，起点为已fetch核实的main e3d420a。用户要求继续剩余结构优化，并关注其他协作者提交。长时间稳定性仍按此前要求暂缓；正式端口、存档、游戏时钟和已有备份不动。

本轮整理guild/dungeon/siege/hero/welfare/recharge/rune/artifact/battle中可独立命名的存档、配置规则、投影和单位构建职责。协议注册及处理流程保留在原入口，旧导出保持兼容；既有共享缓存和回调只保留一份，不复制状态。提取函数保持算法/时钟/事务/通知次序，既有模块回归、完整套件、原生及实际冷恢复作为验收条件。结构优化不强行承诺性能收益，也不为了缩短文件添加多层转发。

远端协作者分支 `origin/dsh/merge-ours-20261028` 当前c3b8949，主线没有新提交。已核对重叠：hero新增容量计算与抽卡入口，welfare新增chargeDaysOf，另有活动/跨服、矿场旧档、集市和静态缓存等待审增量。本轮保留原模块导出入口，hero暂保留addHero及容量/协议路径便于后续审查；不直接批量合入未验玩法。提交和合并前重新fetch核对新引用及重叠文件。

职责提取已完成，验证收尾及发布进行中。接续计划见[持续开发计划](continuous-development-20261029.md)。

| 原入口 | 原行数→当前行数 | 新职责文件 |
|---|---:|---|
| guild | 3067→2460 | guildState：共享军团状态、ID分配、持久化、查询及技能加成 |
| dungeon | 1941→1686 | dungeonRules：配置、购买规则、关卡及试炼常量 |
| siege | 2109→1374 | siegeState：赛季、全局状态、阵容存档与排行投影 |
| hero | 1408→1098 | heroState：实体与存档；heroProjection：原生英雄行投影 |
| welfare | 1515→867 | welfareState：福利存档、日期轮转、配置与商品交付 |
| recharge | 1359→1011 | rechargeState：充值存档、特权、VIP规则与累计更新 |
| rune | 1147→1015 | runeRules：配置与穿戴资格检查 |
| artifact | 1066→832 | artifactState：神器存档、进度、仓库及属性 |
| battle | 6159→5211 | battleUnitConfig、battleUnits：单位配置、己方及敌方单位构建 |

行数包含末尾换行，仅说明职责搬迁规模。协议处理、奖励事务与通知顺序保留；battle核心回合循环仍大，不把本批说成全部大文件已整理完。旧模块的全部公开导出保持兼容，内部新服务直接引用所属服务。军团Map、加载标记、ID只留一份；军团ID分配通过同一计数器函数完成。dungeon的刷新回调和实例WeakMap保留原入口，battleUnits仅以type引入BattleUnit，避免运行时反向依赖。siege战力投影直接调用projectHero，旧HeroModule.heroToProto保留签名并委托同一函数。

以e3d420a为基线进行AST核对：九个入口全部公开导出集合一致，140个顶层函数与16个提取方法的有效语法token保持一致（仅允许this调用转为独立函数、方法改名以及siege调用同一投影函数）。临时扫描器第一版不理解模板字符串的扫描状态，曾把缩进当成字面量差异；改用TypeScript解析树叶子token且忽略注释后通过。证据在隔离目录equivalence.json，不把此检查当作完整TypeScript类型检查。

验证证据均在server/data/runtime-verification/module-responsibilities：

- 提取前相关654/0；分步状态265/0、战斗/兵符394/0、英雄投影62/0。最终完整2798/0、0跳过，66.022秒，full-tests.log。未为纯搬迁增加实现镜像测试，沿用既有经济/回滚/存档/战斗边界回归。
- 新增原生工具moduleBrowserAcceptance.cjs，runOptimizationAcceptance.cjs --modules使用19750/19751、新库及真正停服同库重启。真实充值与首充/签到拒重、军团创建及公告、神器/兵符穿戴、英雄投影和攻城阵容快照同时核协议与SQL。
- 第一次原生候选误把18031技能协议当捐献，后改为真实18012公告；初版截图只等页面骨架，曾截到过时英雄行、异步攻城弹窗和签到默认皮肤。补客户端模型、可见兵符、签到天数及列表断言，清除无关弹窗后重跑；这些均为验收脚本修正，没有修改产品规则或减弱服务端断言。
- 另跑既有--titles原生工具，真实普通塔2→3战斗、称号转移与实际同库重启通过，根目录rank-title-settlement/optimization-1793282367818。--arena真实竞技场战斗/战报/伤害统计及实际同库重启通过，根目录arena-rank/optimization-1793282596971。最终模块正常3项/冷1项通过，根目录module-responsibilities/optimization-1793282688357；原生三套页面/资源错误0。最终兵符与签到、冷竞技场伤害统计截图已实看；模块正常截图仍有短暂成功提示文字，装备已正确可见，冷签到显示1天及完整奖励列表。隔离监听端口退出。

远端协作者分支历史已改写：c3b8949→6bcd7c3；最新主线仍e3d420a。新增加挂机VIP、擂台7天赛季及排名奖励、常开活动周期，均列入下一批独立审查，不以旧提交哈希直接套用，也未混入当前运行时代码。
