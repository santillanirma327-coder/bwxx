# 成就武将旧战法列表来源保护（2026-11-04）

负责人Codex，基线526a1b1，分支`codex/achieve-hero-tactics-state-20261104`。正式实例、玩家数据、时钟和备份不动；后台共享affinity3/Idle，浏览器串行，持续目标active。

## 独立复现及边界

四份SQLite `achieve-hero-tactics-probe/probe-1793739559193`确认hero.tactics_list槽位值字符串0或位置4暖冷5701仍发8000900物品5个、状态2，坏hero原文保持；日志`achieve-hero-tactics-preflight01.log`。128草案旧版7通过/121失败（3156.1916ms），`achieve-hero-tactics-baseline01.log`；包含缺失列表历史观察抛错的兼容缺口。正式对照后追加。

预计扩已有heroProgressValidation：存在tactics_list为数组，元素对象，数字1～3位置及非负安全整数base_id；缺失/空列表、零和未知合法数值ID、metadata、903英雄旧档保持。rememberTacticsSlots在历史/默认副作用前检查真实hero，并将缺失列表仅按空读取，不新增默认字段。保留原wear优先与旧列表回退，不新增归属/激活/唯一位置/英雄条件。

## 当前验证

业务8081cb0。128正式旧版7通过/121失败（1789.7205ms），`achieve-hero-tactics-baseline02.log`；扩大相关2586/0（135594.4849ms），`achieve-hero-tactics-focused01.log`，含原历史/献祭及所有成就/英雄/战法/战斗/编队/预览/登录。完整进行中，自启动后src/tests保持。

新增`--achieve-hero-tactics-state`隔离20780/20781，新来源`achieve-hero-tactics-native01.log`正常5组/真正冷1组通过，目录`achieve-hero-tactics-state/optimization-1793741004245`。原101/5701/5401真实鼠标拒绝损坏hero旧战法列表，397项归零；顶号、26秒后台、成功设置事务、拥有者断线及12秒离线保留坏原文。只修原行后精确500元宝与战法令5+2，强化装备、英雄/战法/历史及metadata保持；真正停服同库重启拒坏源、修复正常进场并拒重。页面/资源/派发错误0，5701完整5战法令原弹窗及冷重复拒绝页面已实看。

后续云游来源四份SQLite `achieve-dice-state-probe/probe-1793740303747`已确认坏JSON/字符串累计轮次暖冷5101发1000390和7000201各1；另六份SQLite检查缺失累计旧档的round/index/maze_id错误类型，日志`achieve-dice-legacy-preflight01.log`，具体结果后追加。本批未改云游规则。

原战法`achieve-hero-tactics-gameplay-native01.log`正常3组/真正冷1组通过，目录`tactics-gameplay/optimization-1793741184435`。原配置激活和费用、付费解锁、穿戴/转移/卸下、图鉴及原属性保持；真正停服同库重启精确激活/空解锁/卸下/图鉴/钱包/物品，无重复扣费或奖励。旧wear来源串行验收进行中。

旧wear`achieve-hero-tactics-old-wear-native01.log`正常5组/真正冷1组通过，目录`achieve-tactics-wear-state/optimization-1793741283358`，页面/资源/派发错误0。

后续云游六份旧格式SQLite均确认5101发上述两种物品，`achieve-dice-legacy-preflight01.log`；四个字段与根结构180项草案旧版4通过/176失败（1812.7846ms），`achieve-dice-state-baseline01.log`，未计本批全量。原云游浏览器工具依赖固定旧日期和修改游戏时钟，后续改用当前自然日、独立端口/新SQLite及真正同库重启流程验核心玩法，不执行该旧时钟流程；跨日规则由已有本地World时间桩单测覆盖。

## 完整及视觉复核

完整`achieve-hero-tactics-full01.log`8161/0、零跳过/取消（468566.8643ms），自启动后src/tests保持。相关2586/0、新来源5/真正冷1、原战法3/冷1及旧wear5/冷1均通过。

原战法本轮冷截图14行与3/14计数已就绪，但卡片/底部材料图标仍未加载，不称图标正常。原ItemSlot按异步回调设置iconImg.texture，工具此前仅等数据/行/文本及800ms；现补每个实例卡片和底部材料图片可见及非零纹理等待，重跑后再记录实际视觉结果。业务未改，不重跑已通过完整。

最终纹理等待工具`achieve-hero-tactics-texture-native01.log`正常3组/真正冷1组通过，目录`tactics-gameplay/optimization-1793741946026`。冷截图14卡、3/14、图标/名字和底部材料图已实看正常；前一张未就绪截图不称正常图标，也不据此改运行时。页面/资源/派发错误0；完整8161/0适用于相同src/tests，工具补充只改截图就绪条件。

工具补充df3191c，交付前文档/资源951项0失败，发布分支后合并复验。

实施分支031a458已发布，主线合并f27a48b且src/tests/tools树一致；合并后相同扩大相关2586/0（88225.2246ms），`achieve-hero-tactics-merged01.log`。完整8161/0适用于同一业务与测试树，文档/资源951项0失败；发布主线并核对远端后接续云游来源，持续目标active。
