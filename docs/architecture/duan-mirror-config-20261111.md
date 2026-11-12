# 镜像显式排期配置（2026-11-11，实施中）

起点 `6d758896`。默认段位模块已接通，镜像保留2020历史关闭窗口；此前新事件只能调用代码接口，常规部署无法通过配置指定新活动。

本批拟提供可选 `duanMirrorEvent` 配置及 `DUAN_MIRROR_EVENT` JSON 环境变量，明确给出唯一事件id、开始/结束Unix秒数。不配置或显式null保持历史关闭，不自动生成循环活动、不修改世界等级或时钟。新配置仍经过现有活动截止来源校验后才允许启动服务。

纯解析器 `core/duanMirrorConfig.ts` 已完成23项：缺省/null、JSON与对象一致和复制隔离、原signed秒数边界、旧结束活动保留用于恢复、坏类型/字符串数值/小数/未知字段等拒绝。`node --test --test-reporter=tap tests/duanMirrorConfig.test.ts`，23/0、0跳过，226.3612ms，`codex-plan-20261111-mirror-config-parser.log`。当前尚未接入默认启动，不能据此宣称配置已可使用。

后续：配置优先级与严格失败回归；在默认世界启动前配置活动，核实实际冷重启/截止及ID复用守卫；移除镜像验收启动器临时配置事件，改走真实配置并补原生暖冷。持续目标active。

新增真实加载器基线为23通过/2失败（234.2038ms，`codex-plan-20261111-mirror-config-baseline.log`），复现环境变量未加载且坏输入未拒绝。已接入 `loadConfig()`，环境非空覆盖文件，JSON null显式关闭，空环境回退文件。`main.ts`在创建世界后、模块/后台心跳/监听端口启动前调用原活动配置与截止来源检查。镜像验收启动器现在只检查配置，不再注入事件；验收选项生成明确的隔离排期，普通段位选项显式null。

配置、默认接线及原截止回归48/0、0跳过，2337.9545ms，`codex-plan-20261111-mirror-config-first.log`。实际默认入口7进程/同库启动探针 `node tools/duanMirrorConfigBootProbe.ts` 通过，`duan-mirror-config-P4CM6E/report.json`、`codex-plan-20261111-mirror-config-boot-first.log`：实际WS14326读取配置窗口，开期/冷重启仍开，已截止/冷重启仍关；重绑已关闭ID在监听前失败且原global SQL不变；显式关闭返回历史关闭窗口；坏JSON在建SQLite前失败。没有账号/角色创建、没有改世界时钟，最终SQLite完整性ok、角色0。

最新全量和通过真实配置启动的原生暖冷/截止验收继续，不能将前批14766/0冒充本批重新验证结果。

本批最新全量已通过14792项/0失败/0跳过，717687.3332ms，`node --test --test-reporter=tap tests/*.test.ts`，`codex-plan-20261111-mirror-config-full.log`。收紧启动探针的失败退出时限后再跑7进程通过，`duan-mirror-config-qMRxlQ/report.json`、`codex-plan-20261111-mirror-config-boot-final.log`；原WS窗口、冷保持、重绑拒绝、原SQL不变及坏输入不建库均保持。当前处于原23:30停止匹配窗口，通过新配置的完整原生镜像暖冷/到期/回拨在上海零点恢复匹配后接续；正式时钟保持。

2026-11-12最终原生：业务 `50143c69`，默认配置/默认模块链 `--duan-mirror-ranking` 暖6/真正停服同库冷6通过，`duan-mirror-native/optimization-1794412833217`，暖 `mirror-browser-1794412835079`、冷 `mirror-browser-1794413052665`；脚本/客户端/实际资源错误各0，暖冷各1条已重取核验的同源媒体取消。真实第1名、三胜晋级/单场与首达、冷第4场128牌、外部第2名105原生回放均保持，暖第1名页面已实际查看。

`--duan-mirror-clock` 同一业务经三进程通过，`duan-mirror-native/optimization-1794413234245`：暖 `mirror-browser-1794413236195` 5组、到期冷 `mirror-browser-1794413323944` 1组、回拨第三进程 `mirror-browser-1794413337436` 2组；脚本/客户端/实际资源错误各0，暖1条已核验媒体取消、后两进程0。期末原240牌/12令、累计362牌/12令和6000元宝、一封已领取邮件/双收据/固定创建及失效时刻保持；回拨后旧角色和未参赛角色原14326均0，原入口拒绝、显式购次拒绝且不建新存档。实际查看第三进程240/12已领和原生“限时段位赛暂未开启”提示；截图回拨后剩余时间随显示时钟变化，不代表数据库失效时刻被续期。

本批排期及默认链验证已完成，后续主线整体验收/发布见[段位交付](duan-release-20261112.md)。

## 配置方式

可在 `server/config.json` 增加以下字段，或将同一对象JSON写入 `DUAN_MIRROR_EVENT` 环境变量。示例为北京时间2026-11-12 10:00至11-13 10:00；仅说明格式，本仓库默认配置没有启用这个示例。

```json
{"duanMirrorEvent":{"id":"mirror-20261112","start":1794448800,"end":1794535200}}
```

```powershell
$env:DUAN_MIRROR_EVENT='{"id":"mirror-20261112","start":1794448800,"end":1794535200}'
node src/start.mjs
```

字段为事件唯一ID和Unix秒数，沿用原signed时间上限。环境变量非空时优先；`DUAN_MIRROR_EVENT='null'`显式关闭新活动排期，空字符串回退文件。服务按原世界/角色门槛限制玩法；该配置不改世界等级、开服时间或时钟。已截止ID的时间窗口不可重绑，新的活动使用新的ID。原有角色的旧比赛、发奖收据及到期结算继续保留，关闭排期不删除旧档。
