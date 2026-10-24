# 登录流程还原（霸王雄心 1.01.92）

来源：`analysis/main.beautified.js`（PlatformMgr / InsidePlatform / LoginCtrl / NetMgr）

## 启动链路

```
游戏启动
  → GameConfig.getDynamicValue("platformEx")   ← resource/config/2fa64823.json (DynamicConfig.json)
  → PlatformMgr.initPlatform() 按 platformEx 创建平台对象
       manlingmini → MLingMiniPlatform (当前包, 走SDK登录+死域名)
       inside      → InsidePlatform    (内部测试模式, 无SDK, 本地服列表) ← 复活用这个
  → 登录界面 (inside 模式下有账号输入框, isOutside()==false)
  → LoginCtrl.startLogin(account) → InsidePlatform.login() → 自动 returnLogin
  → PlatformMgr.requestServerList()
       inside 模式: 读本地 resource/config/d1d02e59.json (InsideListConfig.json)
  → 选服 → ws://{ip}:{port2} (inside 模式 isNeedWss()==false, 纯 ws 无 TLS)
  → 连接成功 → 发 S10000
```

## 服务器列表格式 (InsideListConfig.json)

```json
{
  "success": true,
  "message": {
    "is_white": 0,
    "server_list": [
      {"platform": "release", "zone_id": 1, "zone_name": "局域网1服",
       "ip": "192.168.x.x", "port2": "55010", "isnew": 0, "recomed": 1, "is_maintain": "0"}
    ]
  }
}
```
- `is_maintain` != "0" 且非白名单账号 → 客户端显示维护中，不让进
- `open_time`（可选）未到 → 提示"服务器暂未开放"

## WebSocket 握手后的协议序列

全部为二进制小端包：`uint32 包长(含命令号2字节) + uint16 命令号 + 负载`。

### 1. S10000 登录（连接成功后客户端立即发送）
| 字段 | 类型 | inside 模式下的值 |
|---|---|---|
| account | string | 玩家输入的账号 |
| tstamp | int32 | Date.now()（毫秒，注意不是秒）|
| ticket | string | "" |
| pf | string | 服列表里的 platform 字段 |
| zoneid | int32 | 服列表里的 zone_id |
| channel_reg | string | "73_0" |
| dispense | string | "" |
| device_id | string | 设备ID |
| device_type | int8 | 1 |
| sign | string | "" |
| cli_ver | string | 客户端版本号 |

### 2. R10000 登录响应（服务器回复）
| 字段 | 类型 | 说明 |
|---|---|---|
| code | int8 | 1=成功；其他=失败，客户端弹 msg 后断开 |
| msg | string | 错误提示 |
| roles | array | 已有角色列表（空则进创角界面）|
| roles[].rid | int64 | 角色ID |
| roles[].name | string | |
| roles[].career | int8 | 职业 |
| roles[].sex | int8 | |
| roles[].lev | int32 | 等级 |
| roles[].reg_time | int32 | 注册时间 |
| version | string | 服务器版本，> "1.01.05"(forceVer) 会强制玩家退出更新。**私服务必回空串或 ≤ 该值** |

### 3. 创角 S10004 → R10004（roles 为空时）
S: `{realm:int8, career:int8, sex:int8, name:string, reg_pf:string, zone_id:int32, sdkuid:string}`
R: `{code:int8, id:int64, msg:string, name:string, pf:string, zone_id:int32, sex:int8, lev:int16, vip_lev:int32, gold:int32, time:int32}`

### 4. 进游戏 S10006 → R10006（选角后）
S: `{rid:int64, time:int32, ticket:string, currentpf:string}`
R: `{code:int8, msg:string, timestamp:int32, world_lev:int16}`
成功后客户端进入主场景（EStateGroup.main）。

### 5. 断线重连 S10007 → R10007（字段同 S10006/R10006）

### 6. 心跳 S10010 → R10010
每 2 秒一次（HEART_TIME=2000），90 秒无响应客户端判掉线。
R: `{now:int32}`（服务器当前时间戳）

### 7. S10012 → R10012 服务器时间/开服时间
R: `{now:int32, open_time:int32}`

## 客户端改造点（仅需改两个 JSON，都在 assets 里）

| 文件（CRC名） | 逻辑名 | 改动 |
|---|---|---|
| `resource/config/2fa64823.json` | DynamicConfig.json | `"platformEx": "manlingmini"` → `"inside"` |
| `resource/config/d1d02e59.json` | InsideListConfig.json | server_list 的 ip/port2 改成局域网服务器 |

改完重打包重签名即可，无需 ROOT、无需 DNS 劫持。
注意：改 platformEx 后 `isNeedWss()` 返回 false，走纯 ws://，自建服务器不需要证书。

## 待办/风险

- [ ] 进游戏后客户端会接连发大量数据请求协议（背包/武将/关卡等），需要逐条实现
- [ ] S10403(语音)/S11834(照片) 的 byte 字段编码存疑，实机验证
- [ ] 热更流程（patchUrlGroup）在 inside 模式下指向测试 CDN，需确认是否会触发强制更新
