# 征收查询和拒绝操作的存档隔离

2026-10-28，负责人Codex，分支codex/tax-query-isolation-20261028，起点2a52ca0。

范围：核实30701查询、30702无资格/无余额/配置拒绝及首次保存失败是否会创建tax/wallet默认或保存无关pending；只读状态从已有真实存档/当前内存读取，合法征收仍在原事务保存扣费、奖励及本时段次数。保持上海0/9/19时段、VIP最高档总加成、原等级奖励及协议不变。

预计修改tax.ts及专项/原生验收工具。验收包括失败前后完整缓存/SQL/dirty、真实pending及冷读、合法首次事务/失败回滚/重试，原征收测试、相关及全量，独立29750/29751专库原鼠标免费/付费、正常查询/拒重/冷重启与实际截图。每批开始及发布前fetch核协作者增量，避免重叠覆盖。

基线8项3通过/5失败：首次查询/合法付费前查询创建tax默认；无余额付费还创建wallet；无等级奖励拒绝残留tax；首次免费实际SQL保存失败后仍留事务外创建的tax。修改status只read已有tax并按原桶计算，canAfford在previewPlayer上预检；真实wallet/tax只在原commitMutation内创建/变更。未更改Player/共用钱包、协议或客户端。最终8/0，原征收7项及VIP只读9项一并24/0；冷测试进一步确认30701前tax确实未加载。

原生工具前两轮保留失败：game01/1793185727918已经免费到账428160，但奖励弹层使随后的付费鼠标未发30702；finally报告遇协议BigInt而未写出，已改BigInt脱敏序列化并保证浏览器finally关闭。game02/1793185910682报告明确Missing rich:30702、真实SQL/原文字余额与免费0次均正确，确认漏清原17021奖励遮罩。工具现于下个鼠标前等待原弹层动画并通过原ViewMgr保留征收界面清理弹层，仍按真实变换边界鼠标点击、没有dispatchEvent伪造。失败库不重置不补发，最终另开game03完整跑。新增Playwright30秒默认等待上限及失败原模型诊断，失败两轮均不算整轮通过。

game03/1793186069946免费/付费真实鼠标均成功，铜钱1284480、元宝80、次数0/0/1正确，随后完整SQL比较仅systemSettings.updated_at变动。查原RoleCtrl.on12011→GlobalCtrl.initSpeedStatus→saveCurSpeedIndex→SettingCtrl.setSysSetValue会额外发送11102；这是成功余额刷新后的合法异步设置保存，不能归因于征收拒绝。最终工具跟踪11102实际发送/回包并等待确认后取成功快照，保留所有模块、所有SQL列（包括时间戳）的严格比较，未过滤systemSettings或放宽拒绝断言。最终使用game04，不把game03记整体通过。

最终正常game04/报告tax-query-browser-1793186311507两项通过。原登录后tax仍不存在，三次原30701返回1/1/1且全部主表/模块SQL不变；贫困号真实20元宝按钮拒绝、原错误提示/次数保持、tax仍不存在。VIP13原鼠标免费/付费各一次，奖励分别428160/856320合计1284480、元宝100→80、次数0/0/1，实际原余额与标签同步，系统设置确认后两次拒重和重拉全部SQL不变。第01/02/03图实看，原模型/协议/资源错误均0。

正常4780（19:18:21）及此前10708（19:08:37）/29528（19:11:40）/9900（19:14:19）经命令、双端口及专库日志核归属后停止。game01/02/03保留失败证据，不删库/改奖励；所有验收均无GM改时间。待最终全量、实际同库game04冷重启及合并复验。

最终完整2581项通过、0失败/取消/跳过，64.93秒（full.log）。实际停服后的同库冷进程19292（19:20:52）加载game04，报告tax-query-browser-1793186479411两项通过：贫困号仍tax缺失/1/1/1/全部SQL不变；VIP13真实冷恢复1284480铜钱/80元宝/0/0/1，原重拉/拒重无任何SQL改变，第06冷图实看，原错误/缺资源/分发异常0。冷19292核命令/时间/双端口/专库后已停止。

复现（server目录）：
```powershell
node --test tests/taxQueryIsolation.test.ts tests/tax.test.ts tests/vipInfoIsolation.test.ts
node --test tests/*.test.ts
$env:HTTP_PORT='29750'; $env:WS_PORT='29751'
$env:DB_FILE='data/runtime-verification/tax-query-isolation/game04.db'
$env:BROWSER_ORIGIN='http://127.0.0.1:29750'
$env:GAME_WEB_ROOT='../client'
$env:GAME_OVERRIDE_ROOT='data/runtime-verification/tax-query-isolation/client04'
$env:LOG_DIR='data/runtime-verification/tax-query-isolation/logs04'
$env:ACCEPTANCE_OUTPUT='data/runtime-verification/tax-query-isolation'
$env:WORLD_LEVEL='108'
node tools/prepareAcceptanceClient.mjs --offline
# 服务终端node src/main.ts；验收终端同环境
node tools/prepareAcceptanceClient.mjs
node tools/taxQueryBrowserAcceptance.cjs
# 正常分支需新空专库。完成存档仅核归属后真实停服同库重启，再：
node tools/taxQueryBrowserAcceptance.cjs --cold
```

协作检查：remote.origin.fetch覆盖refs/heads/*全部分支，发布前两次远端引用快照无变化，main仍2a52ca0，无协作者新增或变更分支；历史分支保留，未经审查不混入本批。下一批核征收奖励协议上限：12011.coin为uint32、17021.num为int32，而原claim只校验本次奖励safeInteger，未检查现有铜钱加奖励能否完整表达。先证明失败/精确上限/付费不扣及冷原界面行为，保留真实VIP加成与时段。

发布：业务72a466b，合入b8c1821，合并后3文件相关24/0（merged.log，0.66秒）。发布前再次fetch主线仍2a52ca0，无协作者新提交。
