# 普通装备与宝器合成结算

2026-10-26，负责人Codex，独立分支codex/ordinary-crafting-audit-20261026，基于主线2aa3dc8，业务a8ad7d3。新增CraftingModule注册17050/17052/17053；完整主线549处理器、0重复、静态候选214。

## 原始契约与实现

来源为原生CombCtrl、CbEquipUi、CbSealUi、CbAuEqUi，以及comb_data#1全部120条配方。普通四部位、金装和四阵营宝器使用原材料、原数量、原等级与原铜钱费用；金装150级并消耗原卷轴，宝器75级。客户端宝器入口对应服务端seal，并非玉石。没有编造缺失的玉石type2=3配方。

- 17050按配方ID和批量数量一次性扣全材料及费用；只接原生bind=1入口，不擅自开放无绑定交易合成。数量/ID必须为协议范围内整数，配置/存档异常拒绝执行。
- 17052只读规划，17053重新按当前库存和钱包规划、原子执行。只处理原生装备一键入口type1–4；金装原生隐藏一键按钮，宝器没有此入口。预览不是库存预留，执行时以当时库存为准。
- 一键按原表升序配方，低阶产物可继续用作高阶材料，只列最终剩余成品；例如9把最低阶武器消耗5491铜钱，得到1把三阶武器，不额外发放已耗掉的中间品。这是本地确定性规划策略，未宣称还原原服内部顺序。单次规划总费用封顶预览coin的uint32范围，多余库存可再次合成；数量严格检查int32。
- 只消耗背包未穿戴、lev=0且没有强化/精炼/天命非零属性3/4/11的实例，绑定优先；不碰同型号的已养成装备。成品创建独立实例，避免通用addItem把新奖励并入仅lev有值的强化实例。重复ID或next_id回退的损坏存档拒绝执行。
- 钱包、材料实例和最终成品同SQLite事务提交。提交后发角色/完整背包和成功包；单件/批量notice7先缓存后17050触发原生动画，动画自然结束才显示奖励；一键原生没有结束动画，使用notice1立即显示。SQL部分保存失败回滚内存和数据库，不发成功或奖励，重试可正常执行。

## 验证

在server目录使用Node.js24：

- 原始主线ordinary-crafting-baseline01.log的12项全部失败，确认为三请求没有处理器。专项最终`node --test tests/ordinaryCrafting.test.ts`21/0（focused03），包括120条原配方逐条精准材料/费用/产物/冷读矩阵、批量、级别/卷轴、保护实例、纯预览、预算级联、异常参数/配置/存档、SQL部分失败/提交后才成功及uint32/int32边界。
- 首轮完整1760/0后，复查发现通用道具合并强化成品风险，改为独立实例并补两项测试；最终`node --test tests/*.test.ts`1762/0/0跳过、72.70秒，ordinary-crafting-full02.log。没有把首轮当最终版本。
- HTTP19190/WS19191、独立runtime-verification/ordinary-crafting/game01.db及client覆盖目录，`node tools/ordinaryCraftingBrowserAcceptance.cjs`，最终native03.log、ordinary-crafting-browser-1792997347985/report.json五组全部通过，errors/nativeErrors/failedRequests均空。
- 原生按钮实际执行普通单件、一键5491精确报价/最终两件成品、金装原装备+卷轴、75级宝器，并分别冷登录验证精确库存/ID/铜钱；强化同型号实例完整保留，材料不足/空一键不重复发奖。工具预置自己的三名隔离角色和合成材料，不修改现有角色或GM时钟。手工选择调用原生选择方法，提交使用真实按钮事件。
- native01前四组通过，宝器部分因工具误用装备按钮hechengBtn而失败；原宝器控件为cp7，修正后native02五组通过。native03进一步等待实际奖励项全部可见，核itemDataGroup的精确base_id/num与显示项，不只核成功包。实看最终一键双成品和宝器奖励截图，背景、贴图、名称与数量显示可用；没有本轮客户端业务补丁。
- `node tools/proto_gap_audit.js --md/--json`实际549注册、0重复，发送表994、静态引用671、未注册445、候选214。候选不代表全部入口可达，也不等于全游戏完成。

复现需设置新的runtime-verification/ordinary-crafting/专用DB、独立空闲HTTP/WS及GAME_OVERRIDE_ROOT；先`node tools/prepareAcceptanceClient.mjs --offline`并启动本分支服务，再同参数运行原生工具。账号、数据库、抓包、截图、原始日志只在本机忽略目录。

## 协作与剩余

本轮再次fetch：origin/main仍2aa3dc8，origin/dsh/migrate-20261024仍ff23084，origin/dsh/time-util-20261026仍f64ad98；无新增推送或文件重叠。未合入未审迁移分支或改写协作者提交，正式9000/9001、正式库和原账号未动。

锦囊17054/17059、坐骑17056、背包自选礼包17037及其他候选另批查证；120条普通配方完成不表示其他合成表已全部实现。下一优先真实背包自选奖励、碎片与养成收益的原子闭环。
