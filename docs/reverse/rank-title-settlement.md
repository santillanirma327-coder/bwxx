# 榜单称号资格、原子授予与唯一资格转移

2026-10-28，负责人Codex，分支`codex/rank-title-settlement-20261028`，起点`b1b7091`。

原Title.refresh用主线stage判断“斩将王”，同战力只统计严格大于自己而使前十超额；已存在的到期记录永不续发。首次授予只标脏不落盘，唯一称号也不撤回旧榜首。原生game01真实type4榜首和12211清单矛盾已复现，报告`rank-title-settlement-browser-1793156194627`，并非靠静态未注册协议猜测。

## 原始资格证据与规则

| designation_data来源 | 称号 | 对应真实榜与字段 |
|---|---|---|
| 43 | 3000001十大战力 | 原15001 type2，fc降序/RID升序，取当前前十 |
| 24 | 3000002还有谁？ | 原15001 type7，arenaPoint降序/RID升序，取第一 |
| 20 | 3000003斩将王！ | 原15001 type4，runningMan已通关正层数降序/RID升序，取第一 |

type是称号来源标识，不是RankType数值。资格依据原配置name/desc和已上线原榜：原AcvConst.trn=20跳openRunManUi(0,true)，普通RgMan面板64921行请求runningMan榜；原枚举runningMan=4，rgman.ts与progress.ts也明确普通模式使用dungeon.his的1010001～1011200，困难独立hard_pass。不能借主线或困难层数替代。原获取按钮type24的历史跳转不一致不在此批改动范围。

- 两个限时称号保留原86399秒：合法且缺失/到期才从本次服务器时刻重新起一段，活期查询不叠加、不续长。不再合格的旧限时称号保留已发有效期，到期后不续发。
- 斩将王配置is_unique=1、time=0，只有当前真实普通榜首可持有；0层不进榜。同分采用原榜RID升序。撤回旧角色的此条所有权与当前穿戴0，其他称号/期限保留，新榜首获得拥有后仍须原按钮穿戴，不自动替用户装备。

## 原子实现

`rankTitles.ts`隔离读取真实排行及各角色存档，在一次SQL事务中保存所有旧资格撤回和新资格授予。新增Player.commitModuleBatch只接同库真实Player，SQL全部提交后才安装cache/清对应dirty；任何write-after异常都无内存或SQL部分转移，无成功清单/资料推送，原查询或后续调度可重试。

新授予角色已有待保存进度同事务落盘，避免奖励比资格源进度更早持久；纯撤回角色仅保存title/look，不提前提交无关待保存模块。没有状态变化的重拉不保存、不初始化派生默认模块。全局唯一资格也覆盖离线旧持有者，保留失败待保存对象的当前权威状态。

原12211/进场重算资格；真实进度调用invalidateRank后合并同轮调度立即重算，原10秒心跳兜底合法续发/失败重试，stop取消待执行任务。只读被动清单不再触发授予。12213/12212穿戴原有“不授予/不续期”保持，唯一资格已失效时只读拒绝，不能借更换保留旧资格。

所有权与旧穿戴先提交，再发原12211/12201/12011和好友资料；查询本人只收到一份12211。续发恰好仍穿戴的限时称号也刷新有效外观，健康好友不因本人socket异常受阻。原12213成功提示补为“称号穿戴成功”，避免原控制器弹出空白提示。没有新增静态空回复。

## 原生列表刷新

game03实看旧持有者截图时发现：SQL和12211模型已撤回唯一称号，但原ChangeLookUi.scmd12211Handler用replaceItemAt([],i)保留旧集合长度，ChangeTitleItem销毁也没有隐藏旧group，第三行仍画“使用中”。不能以SQL/模型通过代替界面通过。

新增tools/patch_title_refresh_client.js严格限定原ChangeLookUi的12211处理器，将旧占位清空替换为removeAll，保留原排序、暂无称号和渲染流程。两个受版本管理的JS全部预检后才写入，重复运行字节幂等；未知输入拒绝。VM在两个真实客户端分别覆盖3→2、3→0及重复/回增；首6项均失败，最终含补丁拒绝/幂等共8项。原生验收另等实际集合长度与可见ChangeTitleItem渲染数量都等于服务端新清单后才截图。

## 回归与原生验收

首12项起点2通过/10失败，随后补即时调度及续发穿戴资料更新，共14项。覆盖三真实榜、同分前十/正层数、合法到期再发/活期不延长、失格旧限时继续有效、跨角色提交前冷读、第二次SQL写后失败回滚/重试、纯查询不提交待保存、离线旧持有者及失格穿戴拒绝、心跳和同轮调度。

```powershell
node --test tests/rankTitle.test.ts tests/titleRefreshClient.test.ts tests/titleWear.test.ts tests/lookExpiry.test.ts tests/rankQuery.test.ts tests/playerInspection.test.ts tests/friendRename.test.ts tests/lookWear.test.ts
node --test tests/*.test.ts
```

修客户端前相关81项通过，完整2495项通过、0失败、0跳过，151.26秒（full02.log）；之前full01为12新增版本的2493项，不冒充最终。客户端修复后针对结算/刷新/穿戴/到期46项通过；最终完整2503项通过、0失败、0跳过，204.79秒（full03.log）。全部原始输出在server/data/runtime-verification/rank-title-settlement/。

独立HTTP29690/WS29691，GAME_OVERRIDE_ROOT为本任务client01，DB_FILE/LOG_DIR/ACCEPTANCE_OUTPUT均在本任务目录，BROWSER_ORIGIN=http://127.0.0.1:29690，GAME_WEB_ROOT=../client、WORLD_LEVEL=108。客户端离线生成后在线核实际路由，浏览器核真实29691；正式环境与GM时钟不改。

`node tools/rankTitleBrowserAcceptance.cjs`三原生角色：普通榜首2层/低主线、挑战者1层/高主线，以及中性观察号。过期FC称号夹具用于真实资格续发，观察号预置已领完在线礼以保持全模块SQL断言。原称号列表/确认均真实鼠标，三次原12211不延长截止；挑战者通过原11001控制器真实战斗再过2/3层，比较同分保留和新榜首自动撤回/授予，观察号零11801请求、完整模块SQL/关系图不变，新持有者用原按钮穿戴。实际同库重启`--cold`核唯一新持有者和原期限。

game02首轮把尚未开始加载的Entity.getIsFighting=false当成完成，第二次请求被客户端拦；game03初轮虽实际自然获胜，但错误要求一回合战斗m_curRoundIndex>0（原计数从0开始）而超时。已实看原胜利/五进阶丹截图，不伪称加载图通过；工具改等真实胜利窗口和非战斗状态，并鼠标关闭原胜利界面返回。game03已过第2层可用--resume从实际进度继续，第3层仍须真战斗，不修改数据库凑榜首。

最终补丁后game04实看旧称号已消失，但工具原先递归计算了隐藏父容器中的备用行，严格行数断言超时，因此不记整轮通过。已让可见性统计尊重各级父容器visible/alpha；保留无info的可见旧group计数，不能靠忽略旧行放宽断言，并增加失败时集合/渲染诊断。新库game05再跑完整两场真实战斗与同库冷恢复。

新库game05正常四项通过，报告rank-title-settlement-browser-1793158259900，真实第3层胜利得6进阶丹、旧榜首只有两行、新持有者斩将王使用中的三张截图均已实看，无原生错误/缺资源。正常进程22312（11:30:49）核命令/双端口/日志专库后停服；随后新进程同库冷验，不用热重连冒充冷恢复。

实际同库冷恢复一项通过，报告rank-title-settlement-browser-1793158411668，新持有者原使用中截图已实看。旧称号拥有/当前0、新唯一拥有/当前3、正常榜首和原限时截止全部保持，错误/资源失败均0。冷进程5976（11:33:21）亦核命令/双端口后退役，17528/27108/22312旧独立实例均已核停，正式9000/9001与正式库未动。

下一批审查称号属性的真实生效口径：当前titleAttrBonus只在battle调用，role.computeFightCapacity及英雄面板未接同一来源，且需核designation_data.attr编号/原AttrNameConst后再确定映射；斩将王闪避2%不能擅改成固定攻血。先复现真实面板/战斗差异，不猜数值或按静态缺口填空协议。

发布版本：业务fa31dc6，合入ed7be78；合并后上述8文件相关回归89项通过、0失败/跳过（merged.log，4.19秒）。
