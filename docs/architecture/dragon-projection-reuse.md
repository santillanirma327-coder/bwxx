# 单次战力计算复用龙脉阵容

2026-10-29，负责人 Codex，分支 `codex/dragon-projection-reuse-20261029`，起点 `30f7e09`。本批减少同一次同步战力计算中的重复扫描，不缓存下一请求的在线状态。业务 `df510c3`、主线合并 `a18799c` 已推送并核实远端。

## 定位与实现

前批高养成100人采样 `mixed-capacity/run-1793214916272/cpu-mixed-100.cpuprofile` 中，普通排行onQuery→rankEntries→rankEntry调用链包含约14.847秒采样；称号心跳同链约0.156秒。六名上阵普通武将会各自调用dgnView，重复扫描88人花名册、筛选/排序使者、检查驻留槽位。未激活时排序后的findIndex去重还有平方级查找。

新增 `dgnEffectiveHeroes` 批量入口，仅在一次同步调用内惰性创建同一个dgnView；空队伍与只有魔将链接的队伍不创建无关视图。computeFightCapacity调用此入口，单英雄面板/战斗调用仍保留dgnEffectiveHero。兽魂时效、英魂、兵法、武阁等逐英雄逻辑及钟表读取顺序不变。每次新计算重新观察未保存成长和配置原地修改，不引入TTL、版本号假设或跨请求衍生缓存。

dgnView排序后用Set保留第一个ID，替代每行findIndex；前置正安全整数ID筛选和原排序规则不变，也不改变源数组。驻留英雄的applyDgnSharing/dgnSharing以及龙脉面板接收当前视图，避免同一路径再次重建。共享的仅是本次内部只读阵容视图；每位武将的虚拟装备/印玺结果仍单独生成，不能修改一人结果而污染另一人或权威存档。

## 回归

新增6项阵容复用回归及1项双驻留装备结果隔离回归，另把原六人战力用例的dgn读取次数从6改为1。覆盖空/纯链接队伍、真实驻留和激活等级、排序/重复ID、每英雄时效读取、原地配置变化及失败后恢复。双驻留夹具明确解锁第二槽，核对两位均有4件借用装备后再修改一人的结果。

初始测试保留 `project-optimization/dragon-projection-before.log`：新批量入口尚不存在导致新文件加载失败，既有战力计数回归明确6≠1。第一阶段相关116/0；进一步加入共享路径断言后两项失败（仍多读一次），`dragon-sharing-before.log`。最终相关117/0、1.953秒；修正双槽夹具后专项16/0、0.561秒，`dragon-projection-final-related.log` / `dragon-sharing-final.log`。完整2739通过、0失败、0跳过，72.547秒，`project-optimization/dragon-projection-full.log`。

## 同配置高养成负载

server目录命令：

```powershell
node --test tests/dgnProjectionReuse.test.ts tests/fightCapacityProjection.test.ts tests/dgn.test.ts tests/dgnSettlement.test.ts tests/dgnSharing.test.ts tests/heroLinkState.test.ts tests/heroLinkEconomy.test.ts tests/rankQuery.test.ts tests/rankTitle.test.ts
node tools/mixedCapacityBench.mjs --levels 50,100 --seconds 15 --fixture cultivated --profile
node --test tests/*.test.ts
node tools/runOptimizationAcceptance.cjs --rank
```

基线沿用前批最终 `mixed-capacity/run-1793214916272`，最终优化 `run-1793215825548`，源码SHA清单只改变role.ts、dgnState.ts、dgnSharing.ts。方法同[英雄预览复制](hero-preview-copy.md)：100个合成高养成角色，88武将/六人阵容/1000历史；50在线阶段另50离线。Windows / Node24.22.1 / i5-1155G7 / 8逻辑核 / 15.79GiB，info/MAX_FPS300及CPU采样。正式9000/9001、正式存档和时钟不动。

| 在线数 | 命令/秒 前→后 | CPU秒 前→后 | 心跳p95 ms 前→后 | 排行p95 ms 前→后 | 最大事件循环 ms 前→后 | 峰值RSS MiB 前→后 |
|---|---:|---:|---:|---:|---:|---:|
| 50 | 52.19→54.24 | 11.656→11.219 | 743.42→654.28 | 2553.92→2284.37 | 2554.33→2443.18 | 636.59→665.68 |
| 100 | 36.46→44.89 | 20.594→19.656 | 13063.87→5893.64 | 12222.42→10252.65 | 12960.40→5683.28 | 681.89→675.09 |

gzip主JS p95：50人4846.04→4394.43ms，100人15501.62→14132.82ms；本阶段追加50人登录耗时：首次20376.64→18842.05ms，扩至100人21862.93→20552.13ms。100人排行p95约降16.1%，命令率约升23.1%；50人内存峰值上升，100人仍有10秒级排行尾延迟和秒级阻塞，不能宣称容量达标。

50阶段命令均964/排行均100，实际18.470→17.773秒；100阶段命令670→760/排行均100，实际18.375→16.931秒。完成工作量不同且单轮含调度/GC噪声，不把CPU总量当等工作量结论。两轮均0请求失败/ERROR、100角色SQL/夹具结构/真正停服同库冷登录全过，各200份真实战报、数据库15,093,760 bytes、完整性ok。证据在本机忽略目录 `server/data/runtime-verification`。

中间版本 `run-1793215666506` 亦通过100SQL/冷恢复，其100人排行p95 8280.59ms、最大阻塞8749.32ms、47.93命令/秒；尚未包含装备共享路径复用，不作为最终源码结果。最终版排行延迟比中间轮上升而最大阻塞下降，保留两个报告，不挑最好结果。此次未重新测试300高养成或小时级持续运行；前批300超时失败仍待解决。

## 原生界面与持久化

排行榜正常三项及真正停服同库冷恢复三项通过，`rank-query/optimization-1793216076390`，正常子目录 `1793216077250`、冷 `1793216095410`。真实40→41升级、即时/冷26121战力一致，页面/原包/资源错误全部0；冷头像详情图实际查看。汇总 `project-optimization/dragon-projection-native-rank.log`。

另外复用既有 `tools/dgnBrowserAcceptance.cjs`，独立19120/19121及新建dgn目录数据库，完成8项原生流程：驻留330级且保留原10级/原装备，激活扣除六使者等级并迁至第七槽，升级331及真实费用，解锁八槽/消耗100龙魂，移除恢复10级并启动冷却，供给者卸装即时撤回4件借用装备，200元宝清冷却再放入且不重复装备，新浏览器登录保持精确存档。结果 `dgn/optimization-1793216107117/dgn-browser-1793216108244`，页面/原包/请求错误全0，最终331级/7占用/8槽图实际查看。

龙脉这8项包含新浏览器登录，**不是服务端重启冷验收**；服务端实际重启证据来自本批排行榜和100角色负载，不能混同。此轮本机执行器由既有runOptimizationAcceptance复制，显式改为dgn工具/新输出目录/19120与19121，保留端口拒占用和IPC正常退出，省去不被dgn工具支持的--cold步骤；可在server目录复现 `node data/runtime-verification/project-optimization/run-dragon-projection-ui.cjs`，执行器与日志仅在本机忽略目录。汇总 `project-optimization/dragon-projection-native-dgn.log`；四个自建监听端口已退出。文档资源385/0及差异检查通过，合并相关117/0，日志 `project-optimization/dragon-projection-merged.log`；工作分支和main均已推送，远端核实 `a18799cdbf79e528863f53e76fb391cdde6a29f3`。
