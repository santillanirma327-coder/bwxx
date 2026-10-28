# 原生头像框更换按钮与持久穿戴

2026-10-28，负责人Codex，分支`codex/look-frame-native-20261028`，起点`a9deff8`。

范围：原生头像框“更换”按钮实际发送S12223；修复此路径的当前穿戴、成功前存档和好友即时刷新。保留已有12222路径、原配置与充值门槛。气泡、称号和查询到期策略另批核验。

## 问题与实现

原客户端`ChangeLookUi.btnClick`在`changeBorderHeadBtn`分支调用`send12223`，`SettingModel.scmd12223Handler`把目标标为唯一使用中。服务端此前把12223当成只解锁：仅标脏、未更新`look.cur.frame`，随后`pushAll`又用旧穿戴覆盖原界面。

隔离原生修前实际点击第二个框10000001后，12223回应成功，但SQL/原界面仍是10000000。报告`look-frame-native-browser-1793151729720`失败，`failure-0.png`已实看：初出茅庐仍为使用中。该复现使用game01，保留原始证据。

12223现复用已有`onWear`：preview隔离校验、原累计充值条件、解锁和当前穿戴同事务、成功后页签/12011/12201及排行和好友更新。事务失败恢复真实模块、SQL和原待保存集合，不发成功或好友变化；可重试。不修改客户端。

## 自动回归

`node --test tests/lookWear.test.ts`修前13项：8通过、5失败，包括新增4项及扩展的原拒绝测试；证明实际按钮路径不落盘、无写后回滚且失败预检创建默认模块。修后与`tests/lookFigureClient.test.ts`合计19通过、0失败。

新增覆盖12223成功回包时冷读确已穿戴、保存后抛错的整块回滚及重试、首次写失败无默认残留、权威列表唯一使用中和12011已提交值；原拒绝测试扩至12223，保留坏ID、充值不足及无关待保存保护。

命令和日志均在server目录：

```powershell
node --test tests/lookWear.test.ts tests/lookFigureClient.test.ts
node --test tests/*.test.ts
```

最终完整2440项通过、0失败、0跳过，101.10秒。原始输出位于`data/runtime-verification/look-frame-native/`的`baseline-tests.log`、`focused.log`与`full.log`，不提交账号/数据库/截图。

## 原生与实际重启

独立HTTP29640/WS29641，`DB_FILE=data/runtime-verification/look-frame-native/game02.db`、`GAME_OVERRIDE_ROOT=data/runtime-verification/look-frame-native/client01`，`ACCEPTANCE_OUTPUT`及`LOG_DIR`均在本任务目录，`GAME_WEB_ROOT=../client`、`WORLD_LEVEL=108`；`BROWSER_ORIGIN=http://127.0.0.1:29640`。客户端先`node tools/prepareAcceptanceClient.mjs --offline`，启动后同工具在线核路由；浏览器核真实WS29641。

`node tools/lookFrameNativeBrowserAcceptance.cjs`正常报告`look-frame-native-browser-1793151797055`两项通过：原头像框列表第二项与确认均为真实鼠标操作，恰一S12223；精确10元条件下SQL和原列表穿戴10000001、唯一使用中，观察者零11801查询收到真实新框，完整观察者模块SQL/好友图不变。随后原控制器12223尝试100元框被拒绝、穿戴不变且无好友推送。截图02/03已实看，页面/派发/资源错误0。

实际停止服务再启动同一game02，执行`node tools/lookFrameNativeBrowserAcceptance.cjs --cold`，报告`look-frame-native-browser-1793151871801`一项通过：SQL和原列表/好友框均恢复10000001，观察者全部模块与关系图不变，错误0；冷截图05已实看。正常和冷验证分别使用不同进程，不通过仅刷新页面冒充服务重启。

首次选用19640时，该端口被其他进程的出站连接占用而非监听，已保留启动错误并改用29640/29641；仅停止本批误启的部分实例，未动占端口的其他进程。自有17532/2588/15252/27324均核命令、创建时刻及本批端口/专库后退役。正式9000/9001、正式数据库及GM时钟不在本批范围。
