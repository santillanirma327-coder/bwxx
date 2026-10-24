# ★★ 协议表有两份，服务器只读其中一份（踩过的大坑）

```
default-workspace/
  protocol/recv.json              ← 根目录这份：**工具/参考用**，服务器不读！
  server/data/protocol/recv.json  ← 服务器真正读的（server/config.json: "protocolDir": "data/protocol"）
```

- `server/src/core/config.ts:137`：`protocolDir: path.resolve(SERVER_ROOT, file.protocolDir ?? 'data/protocol')`
- `server/config.json`：`"protocolDir": "data/protocol"`

**后果**：改根目录的 `protocol/*.json` 对运行中的服务器**完全无效**，而且不会报错 ——
我为了给 `R11030` 补 `res` 字段改了根目录那份，重启后照样不生效，
排查了很久才发现是文件重复。

**正确做法**：改协议表时**两份一起改**，或者只改 `server/data/protocol/`。

```powershell
# 改完根目录后同步（推荐直接用这条）
Copy-Item protocol\recv.json server\data\protocol\recv.json -Force
Copy-Item protocol\send.json server\data\protocol\send.json -Force
```

## 顺手记录：`R11030` 缺 `res` 字段

客户端 `ETCtrl.rv11030` 第一行是 `if (0 == e.res) { 弹错误框; return; }`，
而协议表里 `R11030` 原本没有 `res` 字段。已在两份都补上：

```
R11030 = res:int8, sign:int8, max_id:int32, start_id:int32, status:int8,
         today_max_count:int16, first_award_ids[], today_pass_ids[]
```

不过要注意：JS 里 `undefined == 0` 是 **false**，所以缺 `res` **不会**让 `rv11030` 中止 ——
这条不是"点击没反应"的元凶，只是补齐协议。

## 过关斩将（11030）最终的字段口径

| 字段 | 值 | 说明 |
|---|---|---|
| `res` | 1 | 客户端第一行判 `0 == res` 才报错 |
| `max_id` / `start_id` | **序号**（第几关）：没打过=1，打完 N 关=N+1 | 客户端拿它查 `trial_data.sheet2`（key 就是 1..1000） |
| `status` | `sign==0` 时 1（ready），否则 0 | `ETConst.EState.ready=1` → 客户端才打开面板 |
| `today_max_count` | 剩余次数 | `typeConfig[1].count(2) + 已购 − 今日已通关` |
| `first_award_ids` | 已达成的档位（每 5 关一档：5,10,…） | `trial_data.sheet3` 的口径 |

实测：`11030 → res=1 sign=0 max_id=1 start_id=1 status=1 today_max_count=2`
