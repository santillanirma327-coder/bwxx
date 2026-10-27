# 角色命名与改名原子存档

2026-10-28，负责人Codex，分支codex/role-rename-atomic-20261028，起点73e346a。

业务a13989e，合入1b9c715；合并后命名/资料/核心/好友/离线时间/全部排行191项通过、0失败，role-rename-merged01.log。

12071/12072原实现直接updateRole并扣钱包、只标记role而未同事务保存就回成功，首次模块或后续写后失败会留下角色名/费用/次数不一致。原12071用Number(sex)||oldSex又将原生女性0当成未选择。范围：保留2~7字、同区重名、前两次免费/后续200元宝与原UI，统一真实事务及预检隔离、写后故障回滚/重试、uint32元宝与uint16次数、重复同请求不再扣费；女性0按原GuideNameUi契约保留。

## 实现与回归

- 两入口共用onRename，预检previewPlayer不创建真实role/wallet或提交无关待保存；原始次数必须整数0~65534，收费时原始元宝必须整数0~4294967295且足额。12072不改变性别，12071明确接受女性0/男性1。
- commitMutation原事务包含精确钱包扣费、角色表姓名/性别、role次数；任意模块或角色表写后失败恢复内存/SQL/原待保存，并回真实失败，可重试。扣费不使用会提前排队通知的costRes；仅提交完成后失效排行、成功回应及原12011。
- 同姓名性别重试12072/已命名12071不再消费或递增；尚未命名的默认同名仍可完成首次命名。没有新增改名卡规则或变更原费用。
- tests/roleRename.test.ts新增14项，起点1通过/13失败→最终14/0；覆盖两入口成功回应时冷读已落盘、模块与角色表写后故障/原待保存/重试、首次失败无默认模块、非法元宝/次数、同请求拒重、女性0/两次免费及重名/长度/余额失败。role-rename-baseline01.log、role-rename-focused02.log。
- 相关99/0：role-rename-related02.log。最终完整node --test tests/*.test.ts为2415通过/0失败/0跳过，70.51秒，role-rename-full02.log；静态585处理器/0重复、184候选/409未注册，role-rename-audit01.json；发布前交接228/0。

## 原生与实际重启

server目录：HTTP_PORT=19610、WS_PORT=19611、DB_FILE=data/runtime-verification/role-rename/game02.db、BROWSER_ORIGIN=http://127.0.0.1:19610、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/role-rename/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108。原覆盖准备工具先offline再真实HTTP检查。

- node tools/roleRenameBrowserAcceptance.cjs最终正常四项，role-rename-browser-1793143262751/report.json：实际打开原GuideNameUi、鼠标女性勾选与确认；初2751/count1/550免费，原changNameUi鼠标免2751/count2/550免费，新2751/count3/350扣200，同名重复不变，改2751/count4/150再扣200，之后再2751拒绝且SQL不变、没有12011。
- 第一轮game01报告1793143102852在工具断言RoleInfo.sex时失败；原RoleInfo.update本来不存此字段，DB与12011已是女性0。工具改核真实wire sex0及SQL0，模型仍核原name/count/gold；全新game02重跑成功，失败记录保留。不改原客户端模型或放松存档断言。
- 停服同库重启后node tools/roleRenameBrowserAcceptance.cjs --cold两项通过，role-rename-browser-1793143523578/report.json：女性0、改2751/count4/150精确恢复，原鼠标再次提交仍提示需要200/元宝不足且SQL无变化。正常/冷页面、派发、资源错误均0。
- 正常原女性引导/付费提示/精确余额/不足弹窗及冷06不足弹窗截图实际查看。GuideCtrl自动打开命名当前仍被已有补丁抑制，本验收直接打开真实原视图，再由真实鼠标提交，不宣称恢复自动引导。
- 自有game01 PID12816、game02正常PID1256、冷PID18868均核命令/创建时刻/双端口/专库日志后停止；19610/19611空闲。正式9000/9001、账号/数据库与GM时钟未动。原始证据和夹具仅留本机。
