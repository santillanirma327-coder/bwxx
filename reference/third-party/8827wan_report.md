# 8827wan 复活版侦察报告 (2026-10-01)

## 已拉取的文件

| 文件 | 说明 |
|---|---|
| `8827wan_index.html` | 入口页 (含加载进度条, SDK 初始化逻辑) |
| `8827wan_manifest.json` | JS 清单, 无 gm.min.js (GM 工具被移除) |
| `8827wan_main.min.js` / `8827wan_main.beautified.js` | 他们的主逻辑 (14.5 万行, 比我们 1.01.92 少约 2 万行) |
| `protocol_8827wan.json` | 他们的协议表: send 855 条 / recv 1046 条 |

## 他们的服务器架构

- SDK: `api.8827wan.com/static/gjsdk/gjh5sdk.js`
- 平台 API (端口区分环境): `sanguobw1.h5gamecdn.club:19005 / :19065 / :19125`
  - `/clientSelectSvr?UserName=xxx` — 服列表, **无需鉴权**, 直接返回 `{lid, servers:[{id,sid,openTime,domain,port,status}]}`
  - `/clientPfInfo` `/clientReportStatus` `/get_coupon_code`
- 游戏服: `sanguobw1.h5gamecdn.club:10532~11382` / `sanguobw2.h5gamecdn.club:10072...` (ws 直连)

## 与官方 1.01.92 的协议差异

- **新增** 49 send / 53 recv: 19178-19199, 19362-19376, 20067, 20403, 31405-31415, 32001-32014 (全新系统)
- **删除** 188 send / 213 recv: 11150-11158, 113xx 全系, 127xx, 31851+ 等 (砍掉的系统)
- **字段变化** 33 send / 98 recv (同一协议号字段改了)

## 结论

- 复活版 = 官方客户端魔改: 换了登录/服列表/公告 API, 增删了玩法系统
- 他们"数据丢一半"大概率是服务端配置没完整拿到, 客户端协议本身他们维护得还行
- 我们以本地 1.01.92 为基座做私服, 他们的新增协议/新系统可作为后续更新的参考素材
- 想研究他们的新系统时, 可以直接用协议表对比 + 连他们服务器抓包 (协议未加密)
