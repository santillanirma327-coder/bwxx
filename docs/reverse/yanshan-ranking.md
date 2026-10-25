# 炎山焰径排行榜接入

2026-10-25，业务a62b9f1，分支codex/yanshan-ranking-cycle-20261025，基于72bec3b。

原客户端YsyjMn.cp14 → YsyjCtrl.opView(1) → DailyDungeonCtrl.openFaRaUi(2)请求S15001.type=26。主线仅有未接线的ysyjRankOf，实际返回空榜。旧隔离服务18872原生复现自己名次为0，日志yanshan-ranking-native-repro.log / yanshan-browser-1792913146066。

现接同区、185级及以上且开启过炎山的在线/离线进度，按当前难度降序、星数降序、角色ID升序稳定排序，val1难度、val2星数，分页保留全榜自己名次，禁止膜拜。坏难度不入榜，单关星数只接受0~3整数。Player.read不创建默认存档；排名不补字段、不推进轮次、不写炎山存档。炎山事务成功后使排行榜缓存失效，回滚不发布刷新。

全部在D:/AI_project/bwxx-unified/server，Node.js 24.22.1验证：

- 新yanshanRanking.test.ts六项，与结算/膜拜相关合计42/0，yanshan-ranking-related.log。
- `node --test tests/*.test.ts`：1397通过、0失败、0跳过，58.35秒，yanshan-ranking-full-scoped.log。首次误用不限定目录的`node --test`发现data/runtime-verification中的历史故障复现副本，1438项中的40项为这些历史预期失败；限定正式tests目录后通过，未删除复现证据或跳过正式测试。
- 仅重启自有19000/19001隔离服务，新PID9024/a62b9f1/server-yanshan-ranking.log，首行核game.db。`node tools/yanshanBrowserAcceptance.cjs --rank --late-difficulty`八项通过，yanshan-ranking-native.log / yanshan-browser-1792913238515。实际按钮显示首关后0/3及冷登录推进后1/0，展示未登录29档29星角色；errors/failedRequests空，两张rank截图实看。其余六项覆盖十关、领奖、拒重、冷登录、10档真胜/30档真败。

正式9000/9001、正式库、原账号池不动；fetch对方仍ff23084，无新增重叠推送。下一步处理最高档结束只弹提示却未开启新轮、resetRound不清进度和本地周期缺失；新周期需集中配置并明确非原服数据。
