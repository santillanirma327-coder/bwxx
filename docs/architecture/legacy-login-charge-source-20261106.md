# 旧登录充值迁移来源守卫（2026-11-06）

本批修复旧 `activity.login.his` 在暖缓存后台保存阶段被 SQL 新值覆盖的问题。旧登录记录是累计充值首周期首次迁移的领取证据，不能因为角色尚未请求 19101/19103 就失去校验。

## 根因

`activity` 的持久化校验此前主要由活动查询、领奖或登录校验路径临时安装。角色刚由 SQL 加载、尚未访问活动时，定时 `flush`、`saveAll`、登出或顶号仍可直接把暖缓存写回，覆盖 SQL 中更完整的 `login.his`。下一次充值会从被覆盖的缓存迁移空历史，19103 可再次发放已领档位。

## 实施

- `Player` 构造时立即为所属 `Repo` 注册针对登录/充值来源的轻量校验；活动功能真正使用后仍切换到完整 `assertActivityDrawSave`。
- 该校验继续同时检查真实 SQL、当前 pending 和前后版本，保护旧 `login.days/last/his`、`charge` 周期/天数/历史及活动共用分片。
- 合法首次迁移仍只把旧 `login.his` 继承到新 `charge.his`；后续周期不重复导入，旧登录天数不作为充值证据。
- 失败保存保留 pending，修复 SQL 后可重试；没有修改正式数据库、系统时钟或原有产品奖励规则。

## 验证

- `node --test tests/legacyChargeHistory.test.ts tests/activityChargeAuthority.test.ts`：167/0。
- 新增回归覆盖：冷加载后未访问活动，直接 `flush`/`saveAll` 不能覆盖 SQL 旧领取历史。
- 原有暖、冷、pending、登录/顶号、真实充值、19103 领取、部分 SQL 失败回滚与重试均保持通过。
- 原生隔离验收沿用 `legacy-charge-history` 与 `charge-authority` 目录；本批变更是通用持久化入口守卫，继续使用现有同库冷启动脚本复验。

持续目标保持 active，下一批继续处理有复现证据的来源差异。
