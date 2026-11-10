# 炎山经济来源与奖励写入边界（2026-11-10）

状态：2026-11-11已合main，合并 `c40a7a79`；负责人 Codex，工作分支 `codex/continuous-capacity-20261110`，起点 `8acd416e`，业务 `06257006`，src树 `2ec887dead8bd2dbff105a9747b9239c4d91407c` 与验收分支一致。最终目标继续按项目文档补齐8827已有内容并达到同等可玩性。

前批实际 World/Repo/公开 S11336 已复现：健康暖背包缓存掩盖坏SQL仍发500；2147483547再领500写成2147484047，超过 signed int32 且领取权已消耗。当前批次针对11331首通、11336星档与终点箱，先建立来源、数量/实例/钱包边界与失败事务回归，再复用现有经济来源与资源后置校验。保持原奖励、真战斗、周重置、合法旧档与只读排行语义。

预计修改 `yanshan.ts`、新增奖励边界回归及隔离原生验收工具。验收包含坏SQL/pending/冷读取拒绝、修复重试、精确signed int32上限、钱包别名合计及经验范围、部分写失败完整回滚、相关/全量测试、原生鼠标及真实停服同库冷恢复。结果执行后再记录；正式端口/库/启动参数保持既有边界。

## 实现与回归

11331/11336在原持久事务内先复用 `assertEconomicState`，独立检查真实SQL与pending钱包/背包，再模拟或发奖。奖励配置拒布尔数量、无效绑定及超uint32条目；发放后复用经济资源后置校验，并核对所有新增/改量背包项的数量与实例ID均在signed int32内。失败回滚首通/星档/终点箱权益、战报、背包、钱包及其他待保存模块，只发失败响应。未改量的合法旧高额资产保持；经验保留现行安全整数范围。

新增 `server/tests/yanshanRewardBounds.test.ts` 最终58项；初始43项在旧代码9通过/34失败（3433.003ms，`continuous-20261110-yanshan-bounds-baseline.log`），修复后43/0，再补重复描述符合计、未改旧高额堆和配置边界15项。真实World/Repo覆盖首通、星档、终点箱各三种来源、坏JSON、精确上限、分配器、钱包别名、经验、部分SQL写入1/2/3及修复重试。

完整回归首轮13886通过/9失败：8项HTTP连接受旧沙箱EACCES拒绝；另1项旧兵法经济夹具的world.deps.repo仍为空对象。将该夹具绑定其实际Repo后，兵法/新增边界合计72/0；不放宽生产校验。最终完整权限下 `node --test --test-reporter=tap tests/*.test.ts` **13895/13895通过，0跳过**（139104.3589ms，`continuous-20261110-yanshan-bounds-full-final.log`）。

扩大相关命令 `node --test --test-reporter=tap tests/yanshan*.test.ts tests/hardTower*.test.ts tests/normalTower*.test.ts tests/heroMethodEconomy.test.ts tests/welfare*.test.ts` **1002/1002通过**（36514.3684ms，`continuous-20261110-yanshan-bounds-related-final.log`）。日志均位于本机忽略的 `server/data/runtime-verification/`，未提交数据库和原始账号。

## 原生暖态与实际停服冷恢复

`node tools/runOptimizationAcceptance.cjs --yanshan-reward-bounds`：独立21280/21281、独立库/客户端/输出目录，`continuous-20261110-yanshan-bounds-native2.log` 完整NATIVE_OK；目录 `yanshan-reward-bounds/optimization-1794325849128`。暖3项/真实停服同库冷1项，两个report passed，page/native/request错误均空，SQLite完整性ok。

- 原生十星宝箱真实鼠标拒2147483148+500，精确保持SQL、领取状态和成功通知。
- 同一健康暖客户端实际坏背包JSON、负数背包、负数钱包SQL均拒领；修复来源后原按钮精确加500至2147483647，实际R17000数量一致，界面变已领取，重复请求不发奖。
- 实际停服、重启同库、同角色重登后保持2147483647、600元宝及已领取UI，再次请求仍拒绝。

已查看暖超限拒绝、修复已领和冷已领三张关键截图。首轮 `native.log` 因旧沙箱禁止本机连接而健康检查超时，服务实际正常启动后由工具正常停服；不计通过。完整权限重跑native2全部通过，无遗留测试服务。

前批来源原生复验 `node tools/runOptimizationAcceptance.cjs --yanshan-state-authority`：`continuous-20261110-yanshan-bounds-source-native.log`、`yanshan-state-authority/optimization-1794326000508` 完整NATIVE_OK，暖2/真实停服同库冷2，已领SQL/坏JSON/负星数拒绝、修复精确500与冷登录拒坏源保持。

未改共享Player/登录/排行或正式启动配置；不将本批专项成功当作整个项目已达到8827同等可玩性。下一批继续核实真实玩法入口和缺陷后再决定实施。

主线集成后同扩大相关命令1002/1002通过（28162.213ms，`continuous-20261111-yanshan-bounds-postmerge.log`），运行时src树逐一一致，差异检查通过。下一步按当前实际注册表复核未实现但真实可达的养成入口；610处理器/0重复、168静态候选只是定位证据，不以候选数推定完成度。
