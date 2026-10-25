# 冥沼真实战报与原生动画

2026-10-26，原业务bf27290，独立发布分支对应417f565；客户端a836c8b对应a4b1bab；最终工具714dade对应5524c71。后端沿用mingzhao代码名，原生界面为冥沼地道。

S11155原实现接受任意有效楼层和最多24场索引，只修改curId，既不能取得本次战斗，也会覆盖胜利后的下一层导航。现在真实挑战在同一玩家事务内保存两场完整战报及lastBattle指针，胜负均可回放；任一战报插入或模块落盘失败，战报、指针和收益一起回滚。只有最近结算楼层的第1/2队可读取，校验区服、角色、类型和楼层/队伍元数据。读取失败友好返回，不改存档、次数、积分、掉落或导航。重复回放和改阵后仍读取当时的队伍。

原生动画有两处真实接线错误：FightConst.ERoundFightType.symbol为33，原60无法走正常结束链；原scene_id=1在fight_scene_data中缺失，客户端读取effect直接抛异常，改用已有101场景作为兼容背景。战斗完成由客户端自然调用remainStage，继续请求第2队并显示结果；验收不再手工调用remainStage跳过动画。开场HP仍使用原始快照，结算HP保留在our_hp_left，不能把最终HP写回开场单位。

客户端SymbolCtrl的凭证状态和挑战详情共用EVT6，R20920会触发已创建的SymbolChallUi.initView读取不存在的enemy_index_list，异常又被原NetMgr.checkRecvStream吞掉。补丁只让完整挑战详情进入该视图，保留普通和炎山条件包装参数，凭证更新继续完成。补丁可重入生成，两个随仓库客户端各装一次，VM三项验证不丢原参数/返回值、不覆盖挑战信息。

新增战报专项七项，覆盖真实录像、只读、冷登录/改阵/重复播放、失败录像无收益、两种部分写入回滚、过期/伪造/损坏/IO拒绝。原生工具同时观察被客户端吞掉的事件异常；在finishRoundFight清理前读取实际12个角色，逐人核对存活与hero_stat、我方最终HP与落盘our_hp_left，并核对实际胜负。真实结果行的两个回放按钮必须自然播放后返回，资源和导航保持一致。

验证记录：

- 组合46aa384：node --test tests/*.test.ts，1532/0、0跳过、52.99秒，mingzhao-records-full-client.log。
- 独立发布a4b1bab：相同命令1511/0、0跳过、53.98秒，mingzhao-release-full.log。独立注册515个处理器，10个冥沼请求各一次；未注册其他待审迁移模块。除注册文件注释外，25个发布文件与已审组合逐字一致。
- 组合周日scene101原生五项通过：mingzhao-records-native-scene.log、mingzhao-browser-1792935411708。首次scene1原生失败已保留日志，不把收包等同实际播放。
- 组合周一真实复活、两场自然完成、双方存活/我方逐人HP和两个回放按钮通过，但整轮最终标失败：工具未打开布阵页直接cs11157，原编辑器teamLs未初始化而抛异常。报告mingzhao-browser-1792935619753，时钟恢复；已改从opEmb正常入口打开编辑器，再回读两套阵容并实看，未改生产代码迁就工具。
- 独立发布5524c71：19050/19051、新mingzhao-records/game-release-20261026-04.db，实际执行node tools/mingzhaoBrowserAcceptance.cjs --records --monday。mingzhao-release-native04.log、mingzhao-browser-1792946784157/report.json，五项通过，errors/failedRequests/nativeEventErrors均空、clockRestored=true。周一含真实复活的两队自然播完，逐人最终HP和双方存活一致；两原生回放按钮无重复收益，真实布阵页回读12人，三次买次数及上限、凭证按钮/拒重/冷登录、弱队真败和冷读通过。首场战斗、胜利结果、布阵页、失败结果图实看；回放截图拍到过渡帧，不以该截图宣称角色渲染，回放由实际动画完成及请求链断言验证。

此前周榜、35日凭证、七类战斗规则的证据分别见对应批次文档。NPC、积分、未知控制/毒队细节及101兼容背景仍为明确标注的本地策略，不声称恢复原服全部数值。正式9000/9001、正式库及原账号池未参与本批验收。
