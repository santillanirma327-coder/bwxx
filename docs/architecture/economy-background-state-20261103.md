# 钱包与背包后台存档保护（2026-11-03）

负责人Codex，基线d44031f，实施分支codex/economy-background-state-20261103。接续充值及特权奖励边界；正式9000/9001、玩家数据、系统时钟和备份保持，长期稳定性暂缓。

## 复现与实现

- 原assertEconomicState只为recharge安装保存守卫，wallet/bag虽然能在请求时拒绝坏SQL，但健康pending仍能在定时、断线、顶号和其他事务中覆盖坏持久记录。
- 新69项旧版3通过/66失败（1021.0831ms），economy-background-baseline.log。五种坏SQL分别走flush/saveAll/单角色事务/跨角色批量/Repo直接保存，同时验无关pending、角色行与通知保持。
- 运行时只将原recharge条件注册改为所有明确经济依赖注册，回调只捕获模块键，不捕获角色或连接；原schema完全复用，不添加新的数值约束。
- 扩展首次被拒绝的原生请求也必须安装后台守卫；wallet旧高于uint32的非负安全整数、经验MAX_SAFE_INTEGER和完整背包metadata/exattr继续精确保留。

## 验证进度

- 初修69/0（1122.0635ms），扩展最终专项71/0（1099.4493ms），economy-background-fixed-final.log；首轮相关744/0（17050.7715ms），economy-background-related01.log。
- 完整4855/0（511638.3706ms），economy-background-full01.log；最终相关746/0（30449.0816ms），economy-background-related-final.log，无跳过或取消。新隔离原生钱包20420/20421、背包20430/20431分别使用专库、客户端覆盖与真正停服同库重启；不接正式端口。
- 原生固定先真鼠标普通6元充值与首充原奖，再损坏目标持久行并以真实GM获得13资源/道具形成pending；验证26秒后台、顶号拒绝、设置事务拒绝、12秒离线、只恢复注入行后的自动重试与精确总账。

证据均位于server/data/runtime-verification。Windows/Node24.22.1，测试/浏览器共享两核affinity3、Idle。业务723b81a，主线合并e4ae235且树一致，合并后746/0（17018.6787ms），economy-background-merged.log；文档/资源779项0失败；持续目标active。

## 原客户端和回归

- 钱包正常4组/真正冷1组通过，economy-background-wallet/optimization-1793658052876，economy-background-wallet-native01.log；背包正常4/真正冷1通过，economy-background-bag/optimization-1793658220592，economy-background-bag-native02.log。四模块完整状态、全部余额、metadata、原首充/VIP/特权和充值日均精确保持；仅注入行修复后合法+13待保存进度自动重试一次。页面、资源与原分发异常均0。
- 背包native01已验证原充值和损坏保护，但候选页面未发出10006而超时；工具把候选页置前，等待统一120秒后native02完整通过。未放宽任何SQL、余额或协议断言，旧日志保留。
- 元宝商品旧套件正常4/真正冷2通过，gold-products/optimization-1793658329211，economy-background-gold-regression.log；普通6元与元宝礼包、凭证、特权和成长基金规则保持。
- 实看两个真正冷启动截图：原充值6/30/68/128/198/328/648按钮及赠送值正常，钱包元宝100079、背包元宝100066，聊天浮钮和原拒重提示保留。

提交前fetch：origin/main仍d44031f，协作者ff23084为此前已逐模块审查集成的历史提交，不重复整包合并。20420/20421、20430/20431及20240/20241验收端口均无监听。
