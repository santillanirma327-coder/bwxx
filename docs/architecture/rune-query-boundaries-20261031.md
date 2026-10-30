# 兵符查询与拒绝操作边界（2026-10-31）

基线main 561850d，分支codex/rune-query-boundaries-20261031。四个查询20901/20902/20911/20912原先通过真实Player.get补齐兵符、武将或背包默认值，查询后定时保存会建立或改写模块；兵符mutate即使业务返回res0也提交，可能连带保存其他待写资源。初始13项基线回归全部失败，rune-query-boundaries-baseline.log。额外原生坏JSON登录发现战力计算的runeHandbookOf也通过工厂创建默认值，可能先掩盖损坏SQL；对应新增回归在旧实现27通过/1失败，rune-query-derived-baseline.log。

四个查询现在以纯投影过滤已知、合法、可编码且去重的编号，用previewPlayer读取脱离真实缓存的兵符及其他模块，缺省只存在于该请求中；原SQL文本、待保存值和dirty保持。异常仍返回完整原协议空态，不把异常记录改写成新档。图鉴战力读取真实Player.read，保留只提供get的旧离线诊断夹具兼容，数值公式不变；投影次数断言改为一次read、零次工厂get，原属性与战力断言继续运行。

所有13种写操作在执行前同时校验持久SQL和当前缓存。根数组/null、非法JSON、现有非数组字段、未知或非法编号会明确拒绝并保留；有效缓存不能掩盖损坏持久记录。旧档缺字段和合法数字字符串仅在成功操作的同一事务内迁移，保留额外元数据。返回原业务res0会触发Player事务回滚，在发送原错误前恢复查询产生的默认值、规范化和原有待保存状态，不再提交无关pending内容；成功通知仍在实际SQL提交后发送。部分SQL写后故障也回滚资源、领取/所有权和规范化。

29项新增回归覆盖四查询、13种拒绝操作、pending资源/所有权保持、已存坏JSON/null与坏缓存保护、合法旧字段成功迁移及拒绝回滚、原协议编码、部分写入失败和战力只读。另将祭祀feteBalances的Repo读取改为GameContext.world.deps.repo，避免访问Player私有字段，业务条件和事务保持；祭祀回归及原生另行复验。

最终完整3119/0，0跳过，81.143秒，rune-query-boundaries-release-full-tests.log；兵符、祭祀和两组投影相关246/0，4.515秒，rune-query-boundaries-release-focused-tests.log。最初一次完整通过发生在额外战力修复前，不作为本批最终证据；第二次完整两个旧get次数断言失败，已改为核对新read入口后才得到上述最终结果。

新增--rune-query套件严格使用19960/19961和rune-query-boundaries隔离目录，原客户端真实WebSocket查询/按钮、实际IPC停服同库重启。四类账号为坏books、坏JSON、合法旧字段、缺兵符模块；正常4项/实际冷恢复4项均通过。初次冷验收在图鉴包到达前打开面板，脚本等待已激活超时；修正等待真实HeroCtrl缓存后通过，未修改客户端数据。正常/冷两轮页面、资源、原生分发错误均0。查询/拒绝后逐字核对原SQL和钱包，登录本身也不能覆盖坏记录；正常旧档激活实际HP+20000、ATK+2000、FC+21000，冷启动完全相同，重复激活幂等。

证据根server/data/runtime-verification；rune-query-boundaries-rune-query-native.log输出NATIVE_OK，目录rune-query-boundaries/optimization-1793390406745，正常rune-query-browser-1793390407898、冷rune-query-browser-1793390426557。已实看正常坏字段面板、正常/冷已激活“游鱼走兽”及冷坏JSON灰态截图。坏档拒绝信息以实际20910回包断言核对，不把截图中已消失的提示当可见证据。

原图鉴--rune-handbook正常5/实际冷3通过，rune-query-boundaries-rune-handbook-native.log；最终目录rune-handbook-contract/optimization-1793390686780，正常rune-handbook-browser-1793390687925、冷rune-handbook-cold-browser-1793390699365。复核首轮冷截图发现滚动早于开窗布局稳定，仅renderer.visible不足以证明在屏幕内；已补布局等待及真实滚动到底位置检查后重跑，最终冷截图实看“游鱼走兽”已激活。正常页面/资源0错误，冷页面/资源/原生分发0错误。

祭祀--guild-fete-members正常5/实际冷4通过，rune-query-boundaries-guild-fete-members-native.log；目录guild-fete-members/optimization-1793390578788，正常guild-fete-members-browser-1793390579880、冷guild-fete-members-browser-1793390606792，页面/资源/原生分发0错误。已实看冷普通成员共享3050、个人礼宗庙已完成、三箱已领与12.5万铜钱。六个使用端口19960/61、19940/41、19920/21均经实际绑定探测确认释放。

提交前fetch成功，协作者仍0774dfe，未覆盖其候选模块或署名。本批没有重设活动经济规则，正式端口、数据库、时钟及已有备份未动；长时间稳定性继续暂缓。

发布：业务3297994、合并e0100f5；工作分支已推送，合并相关246/0、4.395秒，rune-query-boundaries-merged-tests.log，提交及合并前协作者均0774dfe。入口文档与持续计划同步后推送main并核实远端引用。
