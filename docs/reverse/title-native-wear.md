# 原生称号穿戴、拥有清单与有效期保护

2026-10-28，负责人Codex，分支`codex/title-native-wear-20261028`，起点`400746a`。

业务`34a53c9`，合入`bd3e043`；合并后称号/外观/好友/资料/排行/改名相关202项通过、0失败，见`merged.log`。

原客户端`ChangeLookUi.changeTitleBtn`发送12213；`SettingModel.scmd12213Handler`将目标设为唯一使用中。服务端此前将它实现为`grantTitle`：任意配置ID均能授予，重复穿戴会续期，但不写`look.cur.title`。12211又下发全部称号，客户端按“列表有此行”判断拥有，未拥有称号被误当作永久解锁。

## 实现范围

- 12213现只穿戴已有且未过期的真实称号；配置不存在、未拥有、过期或0拒绝，不能通过更换获得称号或续期。12212已有兼容穿戴和id0清除行为保留，并一并保护存档。
- 已拥有状态只读预检，不创建真实默认模块；实际外观规范化与穿戴写入在`commitMutation`中，成功前保存。写后异常恢复SQL、模块与原待保存状态，失败只发原失败包，可重试。
- 成功后的12211、12201、12011从隔离投影生成，排行失效和好友资料通知使用已提交值；穿戴不调用刷新授予，不额外加属性。
- `buildTitleList`只读真实title.owned与look.cur，过滤未拥有、到期和无配置记录，保留绝对到期时间戳及唯一使用中。TitleModule和LookModule的全外观刷新共用，避免后者又从错误的look.owned.title生成全量“解锁”清单。
- 原有榜单自动授予和战斗属性计算不变。榜单授予的原子结算、周期续发/唯一资格撤回、当前已佩戴称号到期时全域外观清理另批核验；此次不声称恢复完整原服称号来源。

## 回归与复现

`node --test tests/titleWear.test.ts`修前10项全部失败。修后11项覆盖两个协议成功回包前冷读、写后失败回滚/重试、未知/未拥有/过期拒绝、首次清除失败无默认残留、原12212清除、重复穿戴不续期、有效清单和全外观刷新同源。与lookWear/lookFigureClient共30项通过。

```powershell
node --test tests/titleWear.test.ts tests/lookWear.test.ts tests/lookFigureClient.test.ts
node --test tests/*.test.ts
```

原生修前实际鼠标选“十大战力”并按“穿戴称号”，12213回成功却仍cur.title=0，期限从约一天被延长至约三天，截图已实看。真实失败报告`title-native-wear-browser-1793152262334`在本任务目录保留。

最终全量2451项通过、0失败、0跳过，86.58秒；`full-final.log`为共用列表实现后的最终结果，之前`full.log`的2450项是增加全外观刷新回归前的中间版本。

首轮工具选第四行时未滚动导致点击超出视口，随后复制工具的全局文本替换误改了WebSocket事件名，均纠正后才使用上述真实复现报告；没有将工具超时当作业务复现。最终工具改选首行，WebSocket使用正确的framereceived/framesent。

## 原生验收环境

server目录：独立HTTP29650/WS29651；`DB_FILE=data/runtime-verification/title-native-wear/game02.db`、`GAME_OVERRIDE_ROOT=data/runtime-verification/title-native-wear/client01`、`BROWSER_ORIGIN=http://127.0.0.1:29650`，`ACCEPTANCE_OUTPUT`和`LOG_DIR`均在本任务目录；`GAME_WEB_ROOT=../client`、`WORLD_LEVEL=108`。prepareAcceptanceClient先离线生成，服务启动后在线核实际路由，浏览器核WS29651。

`node tools/titleNativeWearBrowserAcceptance.cjs`使用两名隔离角色、真实好友关系和预置的一小时限时称号夹具；不冒称夹具通过玩法获得。工具实际鼠标选择原称号行和原确认按钮，核恰一12213、持久当前穿戴/真实到期不变、原生使用中、好友零查询资料更新及观察者完整模块SQL/关系图不变。原控制器尝试未拥有称号必须失败且不产生好友推送。

停服后同库重启，再执行`node tools/titleNativeWearBrowserAcceptance.cjs --cold`，核原清单/穿戴与好友数据恢复，原期限不变。截图、账号、数据库和原始报告仅留本机`data/runtime-verification/title-native-wear/`。

最终正常报告`title-native-wear-browser-1793152312116`两项通过，实际同库重启冷报告`title-native-wear-browser-1793152420597`一项通过；页面/派发/资源错误0，正常02与冷05截图已实看：十大战力真实使用中，剩余时间自然减少。好友界面并不渲染称号文字，此处对好友称号更新的验收依据是原11801和原列表数据中的真实key4，没有将头像截图声称为称号视觉显示。

自有修前652、修后19620、冷21844已核命令行、创建时刻、双端口和本批数据库日志后退役；正式环境、账号池和GM时钟未动。
