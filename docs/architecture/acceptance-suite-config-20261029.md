# 原生验收套件配置整理（2026-10-29）

分支codex/acceptance-suite-config-20261029，基线9f377ab。runOptimizationAcceptance原先在参数、端口、脚本、证据目录、环境和冷入口分别维护十种选择，新增套件容易漏改其中一处。现统一为acceptanceSuites.cjs配置，runner只消费一次选择结果；独立端口探测、同库重启和停服finally沿用原实现。

临时VM核对仅执行旧/新启动前配置段，文件创建使用空实现，不启动进程或监听端口。固定时间戳，对默认、十个选项及重复--rank共12组逐一比较端口、脚本、目录、全部环境、冷参数；随机票据密钥仅检查64位十六进制并脱敏比较，未输出真实密钥。12组一致，4组非法/混选参数新旧均拒绝，11种套件共22个端口互不重复。证据server/data/runtime-verification/acceptance-suite-config/selection-equivalence.json。

新runner实际执行--cycles：原生正常2/实际同库冷2通过，页面/资源错误0。证据cycles-and-rewards-audit/optimization-1793285726598，正常cycle-browser-1793285727741、冷cycle-browser-1793285738636；acceptance-suite-config/native.log为NATIVE_OK，19770/19771监听退出。运行时、客户端、配置及协议相对基线Git差异为空，沿用上一批完整2856项结果，不把只改工具说成新增完整回归。工具语法与diff检查通过。

本次是维护性整理，不声称游戏性能提高。继续审查未合入活动；未据候选源码注释所称“另一对话拍板”替用户在本会话批准新规则。

发布核验：业务0c3e941、合并8375f31，运行时Git差异为空；上一批征收分支2f4f677与main文档9f377ab均ls-remote核实。入口文档及本批分支随推送核实。
