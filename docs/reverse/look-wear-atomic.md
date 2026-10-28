# 外观穿戴原子存档

2026-10-28，负责人Codex，分支codex/look-wear-atomic-20261028，起点c68d158。

业务3c985ce，合入8afd74a；合并后外观/原生视图/好友/命名/资料/离线/排行199项通过、0失败，look-wear-merged01.log。

12222头像框/12232头像/12242展示形象原穿戴成功先回应，仅标脏未落盘；失败校验也创建look/hero/wallet/recharge默认模块。范围：原配置和解锁门槛保持，隔离预检、穿戴及附带解锁同事务成功前落盘，写后失败无通知且可重试，以原11801更新好友外观。普通外观查询/单独解锁与到期策略另批核验。

## 实现与回归

- onWear先在previewPlayer检查原配置、头像/形象条件、头像框原累计充值门槛和已有解锁；失败不创建真实默认模块或提交无关脏数据。真正的解锁和cur更新都置于commitMutation，成功回应前落盘；写后异常恢复模块/内存/待保存并给失败回应，可原请求重试。
- 成功后只从投影生成页签/角色包，头像/头像框/形象、排行、好友立即使用已提交值。解锁通知延至事务提交。尊重原协议：12222穿戴、12232头像、12242形象；当前头像框原按钮实际发12223，本次没有宣称按钮鼠标路径改成12222，也未改协议。
- tests/lookWear.test.ts新增9项起点0通过/9失败→9/0，覆盖三类成功回应前冷读、各自写后回滚及重试、无默认外观/武将/钱包/充值存档、坏ID和未达充值拒绝、旧外观存档规范化。单测验收工具tests/lookFigureClient.test.ts先起点4通过/2失败，真实发现原ChangeLookUi.setHeroModel在当前0/缺配置时解引用base_id导致整个设置视图派发异常；修复后两份客户端各3项均通过，核空模型清旧模型/条件提示和正常模型动画。
- 区分原生验收前后端职责：tools/patch_look_figure_client.js对原min客户端ChangeLookUi的setHeroModel局部保护，幂等应用于client及隔离client；原资料页空形象配置不再抛错。未改美术资源。修复前首轮双端在头像/形象/头像框都显示持久成功，但观察到这个原视图错误；错误证据保留在look-wear-browser-1793144440504。
- 单项+客户端定向15/0，look-wear-focused03.log；最终完整`node --test tests/*.test.ts`为2436通过/0失败/0跳过、70.44秒，look-wear-full02.log。相关测试在客户端补丁最终测试之前193/0；协议审计585注册/0重复、184候选/409未注册，look-wear-audit01.log。

## 双端与实际重启

server目录HTTP_PORT=19630、WS_PORT=19631、DB_FILE=data/runtime-verification/look-wear/game02.db、BROWSER_ORIGIN=http://127.0.0.1:19630、GAME_WEB_ROOT=../client、GAME_OVERRIDE_ROOT=data/runtime-verification/look-wear/client01、LOG_DIR为本任务logs、ACCEPTANCE_OUTPUT为本任务目录、WORLD_LEVEL=108；客户端先`node tools/prepareAcceptanceClient.mjs --offline`，启动后同命令移除`--offline`核真实HTTP路由，浏览器核19631。

- `node tools/lookWearBrowserAcceptance.cjs`最终report look-wear-browser-1793149647967四项：双客户端打开原好友界面；实际原头像列表点击曹操头像及原“更换”确认鼠标，12232后头像配置100002先落盘/再成功，好友观察者未请求11801且自动更新画像；原展示形象列表鼠标选曹操及确认，12242先持久化10502001并同步好友形象；原头像框更换按钮经核是S12223，本验收对已确认存在的12222服务器穿戴路由调用原SettingCtrl发送接口、确认10元门槛和持久刷新，没有伪称鼠标按钮发送12222。
- 真实浏览器上已有首次figure=0异常已消除。页面派发错误、资源失败、HTTP资源错误均0；实际打开原头像及形象界面，冷06头像选中、冷07曹操形象“使用中”截图实看。
- 停服后同一game02重启，`node tools/lookWearBrowserAcceptance.cjs --cold` report look-wear-browser-1793149730197两项：数据库姓名/存档分别精确恢复head100002、frame10000001、figure10502001；原设置头像页和形象页对应“选中/使用中”，好友头像也正确，观察者完整模块SQL与好友图不变。
- 自有game01 PID23524、game02正常PID3272、冷PID24432均按命令行/创建时间/双端口/专库日志核实后停止，19630/19631空闲。正式9000/9001、正式数据库/账号、GM时钟未动；隔离账号/原始报告保留本机。
