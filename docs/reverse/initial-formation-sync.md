# 首次自动布阵的保存、武将上阵标记与战力同步

2026-10-27，负责人Codex，codex/initial-formation-sync-20261027，基于06cff27。修复FormationModule.onEnter，不新增协议，仍557处理器/206静态候选。

武将转化原生验收发现：空主阵容首次进入时，HeroModule与RoleModule先发了未上阵的英雄/战力，后面的FormationModule才自动补齐阵容；它只标脏并发14012，既未立即保存，也未重发英雄field_list/角色战力。因此服务器已经把英雄视为上阵保护，原客户端仍把它显示为未上阵、允许点选，操作才被服务器拒绝，队伍光环和总战力也会暂时不一致。

保留原来“空主阵容自动将已有武将按顺序选入、最多六名”的策略。实际补位时用事务完成自动阵容与派生模块保存，提交后先发正确20000/12011，再发权威14012；补位仅接受真实正整数、唯一拥有ID，已存在主阵容不改，试炼和其他sign保存队伍不动。已保存非空阵容和没有英雄时保持原轻量入场，不强制写库或重复发英雄列表。SQL部分写失败恢复空阵容与内存，不发假已上阵/战力，发原表错误码2150031与空14012，可重试初始化。无需修改客户端或变更登录状态机。

## 验证

- 起始7项5失败/2通过，最终7/0：初始标记/队伍光环战力/包顺序、任一正确包发送时阵容已持久化、最多六名且其他队伍不动、非空保存队伍无额外写、部分SQL失败回滚重试、空英雄不造队伍/不刷属性、冷进入不重复初始化。
- 相关`node --test tests/initialFormationSync.test.ts tests/coreSafety.test.ts tests/achieve.test.ts tests/countryRoad.test.ts tests/heroConversion.test.ts`68/0；完整`node --test tests/*.test.ts`1966/0/0跳过70.93秒，initial-formation-full01.log。
- 独立HTTP19310/WS19311、runtime-verification/initial-formation/game01.db与专用client覆盖目录，`node tools/initialFormationBrowserAcceptance.cjs`native01四组通过，initial-formation-browser-1793063603544/report.json；errors/nativeErrors/failedRequests均空。
- 真实首次登录三名英雄自动上阵，DB立即有精确主阵容，原有trial/bySign不改；正确英雄标记和非零战力在三人阵容通知之前发出，真实缓存与角色包一致。打开原转化页时七星司马懿立即带上阵锁，实际点击显示“武将处于主线关卡上阵中”，不发转化/不扣材料；协议绕过仍正确拒绝。冷登录恢复同一阵容、标记和战力，无库存/英雄变化。实际锁和提示截图已查看，有可用贴图。
- 仅工具自己的测试角色/空主阵容，不动原账号/正式9000与9001/GM时钟。账号、DB、截图、抓包、日志留本机忽略目录。

fetch对方仍ff23084/f64ad98无新增推送或文件冲突。下一批继续20080/20081羁绊链接，按原说明补共享成长/装备、同战互斥、解除费用和被链接英雄保护；此轮只解决已经复现的首次自动布阵同步，不宣称全部阵容或登录边界已无缺陷。
