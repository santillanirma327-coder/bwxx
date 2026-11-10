# 炎山榜独立只读进度投影（2026-11-10）

状态：建立真实World公开协议失败基线，尚未修改运行时。负责人Codex，分支`codex/continuous-capacity-20261110`，起始主线`f3a2a99`，持续目标active。

独立World/Repo/type26已观测到：合法难度1/3星正常上榜，pending英雄变坏后整个角色被隐藏，修复英雄后再次上榜，查询SQL不变。本地证据`server/data/runtime-verification/continuous-20261110-yanshan-world-baseline.json`。原因是炎山榜先构建包含战力/副本的完整投影，而实际只消费炎山难度与星数。

现有`yanshanRanking.test.ts`使用手写World跳过了真实投影；本批改用真实World和真实在线/离线来源，并保留原排序、分页、区域、等级、坏分值、只读旧档及真实成功/失败结算测试。补坏英雄与禁止无关模块读取两项公开协议基线。

预期修改：`rankSnapshots.ts`增加仅捕获炎山进度的标量投影，`world.ts`提供对应范围，`rank.ts`只消费该投影，`rankQueryBatch.ts`允许同批网络查询复用。保留正常难度/星数排序、自身分页、185级限制、只读旧档和离线30秒/在线即时刷新及身份隔离契约；不引入跨请求战力缓存。

验证将覆盖真实World/Repo协议、在线/失败保存保留、离线边界、调用者隔离和网络批次；扩充已有隔离原生rank验收，使用原炎山面板按钮与真实客户端榜单，核持久目标与本人进度并实际重启。然后执行全量及针对type26的300培养型负载和冷恢复，通过后才集成主线。

改前命令`node --test --test-reporter=tap tests/yanshanRanking.test.ts`，原6项在真实World上通过，新增2项失败（目标合法1/6进度被坏英雄或无关模块读取限制隐藏），日志`server/data/runtime-verification/continuous-20261110-yanshan-rank-baseline.log`。坏英雄夹具保留合法SQL roster与真实上阵ID，仅pending heroes字段损坏，不把空阵型未触发战力读取算作有效复现。

工具增加`--rank-type 26`（限定cultivated）；仅该选项种入三组难度0/1/2及星数3/6/9的合成炎山进度，默认type2/3夹具不变。混合阶段核实际回包类型、人数、自身难度与星数，落盘核完整炎山JSON且冷重启后逐角色再查询真实type26。此为合成负载存档，不声称真实逐关获得。

工具专项10/0（644.0641ms），双角色3秒type26烟测passed=true、SQL完整性ok且同库冷恢复与冷榜单各2。下一步在未改运行时的同工具版本建立300角色type26基线；运行期间保持来源文件不变，再实施独立投影。
