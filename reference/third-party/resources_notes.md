# 外部资源线索

## 复活运营版入口 (2026-10-01 用户提供)

- 游戏 iframe: `https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/index8827wan_1408.html`
- 平台: 8827wan.com, sdk 登录接口 `mediawide.php`
- 资源 CDN 根: `https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/`
- 渠道参数: `channelExt` 为 base64 JSON (含 sdkloginmodel / 时间戳等)
- URL 携带会话参数: `user_id` / `user_account` / `sign` / `device_id` 等 (有时效性, 仅作协议参考, 原值见聊天记录)

## 官方已倒闭的原始域名 (客户端 1.01.92 内置)

- `register-sgh5.shiyuegame.com` — 注册/登录 API
- `oss.api.shiyuegame.com/index.php` — API 网关
- `sgh5-cdn.shiyuegame.com` — 热更 CDN (`/sgh5/formal/mling/newminipatch/` 等路径)
- `s1-release-sgh5.shiyuegame.com` — 正式服入口
- `s1-taptest-sgh5.shiyuegame.com` — 测试服入口

## 可利用点

- 复活版的客户端 JS/配置可以从 CDN 拉取, 与本地 1.01.92 对比:
  他们可能修过协议字段、补过配置数据, 差异部分就是"丢失数据"的线索
- iframe 入口页本身会暴露他们热更/资源清单的 URL 规则
