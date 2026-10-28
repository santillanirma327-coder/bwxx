# 头像框真实拥有清单与充值资格原子初始化

2026-10-28，负责人Codex，分支`codex/frame-info-ownership-20261028`，起点`4a8909d`。

业务`55ab9f9`，合入`6b1a6cc`；合并后框资格/气泡/称号/外观/好友/资料/排行/改名219项通过、0失败，见merged.log。

原生`ChangeHeadBorderItem`和详情按`getHeadBorderDataById`能否查到一行判断拥有；12221此前返回全部25个配置，使未达充值/未获活动框都被当成已拥有，显示“更换”。同时自动解锁只标脏未落盘，查询创建look/wallet/recharge默认模块；不带充值描述的活动框又被当成0元免费使用。

## 实现范围

- 原12221请求先以preview规范化/计算资格，仅原desc中明确“累计充值N元”的条目能够自动授予。金额仍取wallet.money与recharge.total_yuan较大值，不以show展示门槛代替。
- 新符合资格的框在一个commitMutation中保存后才发送12221；失败回滚模块、SQL和原待保存集合，无假拥有列表，可原请求重试。没有新资格的重复查询不保存、不创建默认模块，不提交无关待保存状态。首次0元只投影初始赠送，无数据库副作用。
- pushFrame为只读投影，成功穿戴回复和被动外观刷新不再执行第二次授予/初始化。拥有列表只包含初始赠送、已获且有效的框，并保留原充值资格校验；限时time改为绝对epoch，永久优先残留计时器。唯一使用中跟随当前有效穿戴；无效当前项只在面板投影回默认，全域到期清理另批。
- 12222/12223仍保留原充值条件及原子穿戴；非充值来源只能使用真实已拥有有效框，不能把活动框“没有价格”当成免费授予。活动来源/领取协议没有被伪造；已拥有的活动框可使用，限时不续期。

## 自动回归

新增8项起点全部失败，修后通过。涵盖无默认模块初始查询、10/100元真实档位及成功包前冷读、首次write-after失败恢复/重试、已初始化后多次查询不写入、不提交原待保存、两充值口径较大值、两个穿戴协议拒绝未拥有/到期活动框、已有永久/限时活动框真实穿戴与期限不变。

```powershell
node --test tests/frameInfo.test.ts tests/lookWear.test.ts tests/bubbleWear.test.ts tests/titleWear.test.ts
node --test tests/*.test.ts
```

相关41项通过、0失败；基线及最终原始日志位于server的`data/runtime-verification/frame-info-ownership/`。

最终完整2468项通过、0失败、0跳过，89.72秒，full.log；最终逻辑之后仅校正了过期协议注释，没有业务变动。

## 原生环境与真实复现

独立HTTP29670/WS29671，`DB_FILE=data/runtime-verification/frame-info-ownership/game02.db`、`GAME_OVERRIDE_ROOT=data/runtime-verification/frame-info-ownership/client01`、`BROWSER_ORIGIN=http://127.0.0.1:29670`，LOG_DIR及ACCEPTANCE_OUTPUT均为本任务目录，GAME_WEB_ROOT=../client、WORLD_LEVEL=108。prepareAcceptanceClient先离线生成，启动后在线核实际路由，浏览器核WS29671。

修前game01正常充值10元，鼠标选100元框10000002仍显示“更换”，报告`frame-info-ownership-browser-1793153232792`失败，00截图已实看。修后工具`node tools/frameInfoBrowserAcceptance.cjs`核真实原格子选择、未拥有框灰态/原获取按钮、100元框不误拥有、10元档先落盘且三次12221不改存档、活动框原控制器绕过拒绝、合法框原确认鼠标持久穿戴与好友零查询/完整观察者SQL和关系图不变。

实际停服同库重启后执行`node tools/frameInfoBrowserAcceptance.cjs --cold`核穿戴、原列表使用中及好友资料恢复。原始账号、数据库、报告和截图只留本机，不提交真实凭据。正式9000/9001、正式库与GM时钟不在本批范围。

正常最终`frame-info-ownership-browser-1793153341321`三项通过，原截图00/01实看为100元框和未获春节框灰态、“前往获取”，初始及10元框仍为彩色；已有框鼠标更换/好友更新正确。实际重启冷`frame-info-ownership-browser-1793153447011`一项通过，05截图实看：略显峥嵘为唯一使用中，未拥有框仍灰态，完整观察者SQL/图不变。页面/派发/资源错误0。

自有修前19788、修后21432、冷17716均核命令行、创建时刻、双端口与专库日志后退役。
