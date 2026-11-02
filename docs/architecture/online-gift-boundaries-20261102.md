# 在线礼包查询、拒绝与持久边界（2026-11-02）

后续已完成后台计时/断线保存及附带事务保护：业务bb3de45、合并95b6eda，相关及合并132/0、完整3831/0、原生功能正常5/真正停服同库重启1通过，见[在线计时保存验收](online-gift-background-20261102.md)。以下为前一批查询/领取边界的历史范围。

负责人Codex；基线40d3e8b；分支codex/online-gift-boundaries-20261102；持续目标active。

原客户端CGCtrl/CGUi使用30110/30111，奖励及累计时长来自welfare_data#4十二档。本批独立SQLite探针复现查询建档且提交无关pending、非法档位拒绝也提交pending；新增最初15项在基线上全部失败，online-gift-boundaries-baseline.log保留。后补实际连续查询/定时结算不丢时长及旧档合法领奖迁移两项。

30110使用独立previewPlayer和连接计时快照，只预览当前在线秒数、默认档及旧迁移，不推进真实计时锚点或保存pending。登录onEnter仍按原链路初始化和持久迁移，连接首次查询仍建立进程内计时标记。30111拒绝改为事务内抛出原提示，完整回滚本次计时/迁移及连接锚点，保持原SQL、资源、角色列、脏标记和无关pending；成功仍按原事务约定保存合法pending。

查询、登录和领取分别检查olGift持久SQL与pending，领取额外检查wallet/bag持久记录与pending。坏JSON/null/数组、坏当前领取列表、非法时间不当作新档覆盖；旧版本无效历史ID仍投影为legacyClaimed，成功操作/登录持久迁移，metadata保留。原离线不累计、回拨不重复记秒、顺序领取、十二档奖励和提交后通知保持。

坏档查询使用首档+零进度+当前时间，而不是档位0：原CGUi对档位0累计成本为0，会立即再次30110。原生工具检查此路径无请求风暴，不伪装全领来隐藏坏档。

server目录专项及相关：

```powershell
node --test --test-concurrency=1 tests/onlineGiftBoundaries.test.ts tests/onlineGiftEconomy.test.ts tests/playerMutationNotifications.test.ts tests/idleSession.test.ts tests/welfareEconomy.test.ts tests/sevenLoginState.test.ts
node --test --test-concurrency=1 tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --online-gift-boundaries
```

相关73/0，online-gift-boundaries-related.log；专项22/0。旧在线测试夹具改为真实onEnter初始化；旧档拒绝检查先持久保存夹具，不再依赖拒绝顺带落盘。所有原有金额/时钟/拒重/故障回滚断言保留。

首轮全量online-gift-boundaries-full.log及原生冷恢复因用户反馈CPU过高主动停止，不记通过。首轮原生正常两项实际完成，十二格真实鼠标点击及坏SQL拒绝均通过，原50元宝奖励截图已实看；实际同库重启未完成。当前全量限制--test-concurrency=1、Idle优先级和一个逻辑CPU。用户随后允许并发但要求正常使用余量，后续测试/浏览器共用最多约四分之一逻辑核心、上限4个的亲和性预算，低优先级运行；当前全量不重启。最终单工作进程全量3773/0/0跳过、551524.2423ms，online-gift-boundaries-full-serial.log；stderr为空。此轮测试及其子进程已实核Idle/亲和性1。

原生工具为独立20190/20191、online-gift-boundaries新库和客户端覆盖。显式夹具种入已累计全部时长，仅验领奖与持久边界，不冒称真实挂机数小时；计时、离线和回拨用专项世界钟验证。奖励预期直接按真实配置及资源映射独立累加，不调用生产发奖函数生成预期。每一格都对全钱包/全背包汇总数量，全部领取后实际停服同库重启核对奖励、metadata和重复拒绝。全部日志及数据库在本机忽略目录server/data/runtime-verification。

本批不声明已保护全项目的损坏记录冷登录或所有定时保存边界；正式端口、数据库、时钟和备份未改，长期稳定性暂缓。未合入活动/跨服候选仍按既有独立审查证据保持隔离；协作者无新增时继续规则明确的主线缺口。

最终原生online-gift-boundaries-native-budget-final.log返回NATIVE_OK，online-gift-boundaries/optimization-1793601268995；正常2项/实际同库重启1项通过，页面/资源/原生分发错误全部0。原生主进程及子进程限制在亲和性3（本机8逻辑核心中的2个）、Idle，和亲和性1的全量共用两个逻辑核心总预算。正常首格50元宝截图已实看，存在前面坏SQL拒绝的短暂toast；冷截图可见顶部350元宝/50万铜钱，工具只保留mainUp，未将空白场景截图称为完整主城视觉通过。

中间一次亲和性2的单核原生bootstrap在资源31%加载时超过默认30秒，online-gift-boundaries-native-budget.log保留failed、无页面/资源错误。只将工具资源加载/进场等待设为120秒，玩法、网络回包和经济断言期限保持；不将该受限环境启动耗时当作性能达标结论。

验收配置的20190/20191、目录、工具、--cold及拒绝多套件已独立检查。下一批核对自选礼包17037是否有相同的正常缓存遮蔽持久SQL问题；在线计时的全部后台保存路径另需继续审查，本批仅对实际入口及其直接事务作上述证明。

业务0013c2c、分支文档5d7904e、主线合并55351ed；合并后运行时/测试/工具与最终被测分支差异为空，相关73/0（4225.6041ms），online-gift-boundaries-merged.log。文档/资源670项0失败。
