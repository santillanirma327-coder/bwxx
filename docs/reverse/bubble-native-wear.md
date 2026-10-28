# 原生聊天气泡穿戴与有效期清单

2026-10-28，负责人Codex，分支`codex/bubble-native-wear-20261028`，起点`c0c63af`。

业务`1aab0d3`及视觉验收补充`93d70da`，合入`29ee75a`/`a92f90a`；合并后气泡/称号/外观/好友/资料/排行/改名211项通过、0失败，见merged.log。

原`ChangeLookUi.chaTBBtn`发送12253，原模型用成功回复的id更新wear_id；服务端此前却按解锁处理，任意有效配置ID可被授予且限时被续长，cur.bubble仍不变。12251返回全部配置，使未拥有气泡看似永久；time发送剩余秒数，但原timerFunc用绝对epoch相减，显示00:00:00。

## 修复范围

12253复用已验证的onWear：隔离规范化和拥有预检，穿戴同事务先落盘，成功后页签/12201/12011及好友资料刷新。只用真实已拥有永久或未过期气泡，初始赠送20000001始终可用；不能通过更换授予或续期。保存失败无假成功或推送，SQL/模块/原待保存集合完整恢复，可重试。

12251改为隔离只读投影，默认新号不产生真实look模块；仅下发初始赠送及已有有效气泡。time为绝对到期时间戳，永久优先于残留计时器；当前气泡已到期时，此面板投影回初始赠送，不复活、不写存档。跨角色资料/聊天当前外观的全域到期清理另批核验。移除已无注册入口的onUnlock/onUnlockBubble，避免保留无条件授予的旧语义；没有新增S12252或未知活动发放来源。

## 回归

新增前8项起点全部失败，修后新增9项覆盖：成功回包前冷读持久值、真实期限不变、写后失败回滚及重试、未知/未拥有/过期/0拒绝、原生列表绝对时间与无伪解锁、首次查询不创建模块、重复穿戴不续期/不残留钱包充值模块、首次默认穿戴失败、永久与残留计时器、已穿戴过期时面板只读回默认。

```powershell
node --test tests/bubbleWear.test.ts tests/titleWear.test.ts tests/lookWear.test.ts tests/lookFigureClient.test.ts
node --test tests/*.test.ts
```

原始日志在server的`data/runtime-verification/bubble-native-wear/`，baseline.log为8项全失败，完整最终结果见full.log。

最终完整2460项通过、0失败、0跳过，93.67秒；包括上述9项及称号/外观既有回归。无新增客户端补丁。

## 原生复现与验收

独立HTTP29660/WS29661，`DB_FILE=data/runtime-verification/bubble-native-wear/game02.db`、`GAME_OVERRIDE_ROOT=data/runtime-verification/bubble-native-wear/client01`、`BROWSER_ORIGIN=http://127.0.0.1:29660`，ACCEPTANCE_OUTPUT及LOG_DIR均在本任务目录，GAME_WEB_ROOT=../client、WORLD_LEVEL=108。客户端先prepareAcceptanceClient离线准备，启动后在线核实际路由，浏览器核WS29661。

修前game01真实鼠标点击“祥云盛世”及“更换”，12253成功而数据库仍cur.bubble=20000001，原界面错误显示使用中且使用期限00:00:00。失败报告`bubble-native-wear-browser-1793152625716`与failure-0截图已实看，保留本机。

`node tools/bubbleNativeWearBrowserAcceptance.cjs`使用双隔离角色/真好友与一小时限时气泡夹具，原生选择格和确认均真实鼠标。核恰一12253、cur.bubble落盘、原期限不变、原生使用中/真实非零倒计时和绝对epoch、未拥有条目不下发；好友零11801查询自动收到key6、完整观察者模块SQL/关系图不变，未拥有20000003原控制器请求被拒绝且无好友推送。好友列表本身不画气泡，资料更新依据为原包/模型数据，不冒称该截图展示气泡文本。

实际停服后同库重启，`node tools/bubbleNativeWearBrowserAcceptance.cjs --cold`核穿戴、真实期限、原生倒计时与好友数据恢复。原始账号/数据库/截图只留本机，不提交凭据。

正常最终`bubble-native-wear-browser-1793152701391`两项通过；实际同库重启后初次冷`1793152783838`一项、补世界聊天的冷`1793152865231`两项数据/贴图检查通过，但实看截图06只拍到灰色过渡画面，不能作为视觉通过。工具补原生面板自然显示等待后，新进程同库最终`1793152979615`两项通过；截图06实看为真实接收方聊天行，黄色祥云气泡和消息文字清晰可见，10400的key6及原行_iPaths/真实texture均正确。正常02/冷05截图也已实看，期限自然减少，未误显示永久或00:00:00。页面/派发/资源错误0。

自有修前15696、修后14376、冷8028/11464均核命令行、创建时刻、双端口及专库日志后退役。正式9000/9001、正式账号/数据库与GM时钟未动。
