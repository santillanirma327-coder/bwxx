# 炎山本地周循环与最高档重置

2026-10-25，业务652af1c，codex/yanshan-weekly-reset-20261025，基于142e3f5。

旧逻辑最高档满星领奖后只清perfect/弹notice4，未清本轮关卡、首通和宝箱标记；另有未被任何调用方使用的resetRound，同样不清进度、不立即保存且可超最大难度。本批删除该无调用的不安全入口，所有轮次改变均留在S11330既有事务内。

原配置只有“下次重置提升难度”文字，没有周期。现将兼容规则集中写入server/data/local-gameplay/yanshan.json.reset，明确标注非8827原服时间表：每周一00:00 Asia/Shanghai；低于最高档仍保留已验收的满星全部领奖后立即升一级；最高档满星后等到下一周，届时真正清空当前轮并保留难度。未满星跨周也在原难度开始新轮。两套布阵、背包和其他难度记录保留。

有任何已达成但未领取的星数/终点奖励时，延后重置到领取后下一次打开面板；不会自动没收或补发，也不倒算离线多周奖励。reset_time返回真实下次边界（待领奖时保留过期边界）；轮次结算在打开面板时执行，不承诺停留界面不操作时自动跳转。旧存档首次面板只补未来边界，已清perfect的旧最高档由真实30星识别。回拨时钟、反复打开、冷登录均不能重复重置或发奖；is_reset只发一次，遵循原生关闭后重开流程。

Node.js 24.22.1，D:/AI_project/bwxx-unified/server，隔离19000/19001 / runtime-verification/game.db：

- 旧服务9024上`--weekly-reset --cycle-only`复现过期最高档仍保留十关firstGot，yanshan-cycle-native-repro.log / yanshan-browser-1792913942257。周期测试使用自己新建并明确预置边界/进度的隔离角色，不冒称最高档真实打通，不改全服时钟。
- 新yanshanCycle.test.ts14项：时区边界、迁移、低档升级、最高档不提前刷/每周真正重置、未满星、四种待领奖、部分落盘失败回滚、跳过离线多周/回拨、只读榜、实际重复首通。炎山相关68/0，yanshan-cycle-related.log。
- `node --test tests/*.test.ts`1411/0、0跳过、51.78秒，yanshan-cycle-full.log。首版重复首通测试错把实际两星写成必得三星，已改为检查真实正星数/持久化和奖励仅一次，不改战斗去迁就测试。
- 核9024命令及隔离库后仅重启自有服务，新24096 / server-yanshan-cycle.log，加载652af1c。周期原生两项通过，yanshan-cycle-native-special.log / yanshan-browser-1792914017780，两张cycle截图实看，最高档0/30且显示实际倒计时。完整`--rank --late-difficulty --weekly-reset`十项通过，yanshan-cycle-native-full.log / yanshan-browser-1792914067121，errors/failedRequests空；待领500残卷保留、拒重后新轮实际首通600、合计1100且冷登录一致。

正式9000/9001、正式库、原账号池未操作；fetch对方仍ff23084。后续优先审计冥沼地道（源码命名mingzhao，部分旧文档误称命诏）的真实双队、失败扣次/积分/奖励及持久化；尚未合入主线。
