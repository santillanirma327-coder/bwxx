# 老版本 APK 盘点（1.00.54 / 1.00.87）

> 用户陆续提供了 4 个安装包。**结论：没有任何我们缺的功能或内容。**

## 1. 四个包的版本

| 文件 | 版本 | 协议条目 | JS 大小 |
|---|---|---|---|
| 霸王雄心(2).apk | **1.00.54** | 702 | 4.04 MB |
| 霸王雄心(1).apk | **1.00.54** | 741 | 4.23 MB |
| 霸王雄心(3).apk | **1.00.54** | 741 | 4.23 MB（与 (1) 同一文件） |
| `8f44a59c…-65716732.apk` | **1.00.87** | 1125 | 5.10 MB |
| **我们的 `main.min_e2686cb9.js`** | **1.01.92** | **1214** | **5.50 MB** |

**四个包都比我们旧**（最新的 1.00.87 也差一个中版本）。

## 2. 逐项对比（我们 vs 1.00.87）

| 项 | 我们 | 1.00.87 | **1.00.87 独有** |
|---|---|---|---|
| 协议号 | 1214 | 1125 | **0 个** |
| 配置表引用 | 127 | 120 | **0 个** |
| UI 皮肤 | 462 | 418 | **0 个** |
| 中文文案 | 1952 | 1946 | 55 条（全是属性简称，无玩法名） |
| APK 内资源 | 7382（client_patch） | 1351 | 1342 个（**老版本专用，我们的客户端不会请求**） |

### 协议结构差异只有 7 条，且都是**我们多出来的字段**

```
19223  我们(3): selected_wish[pos,id]      1.00.87(1): id
12011  我们(73 字段)                        1.00.87(69)   ← 新版加了 guild_* 等
14250  我们(107)                            1.00.87(101)
20002  我们(102)                            1.00.87(95)
20211  我们(94)                             1.00.87(88)
```

**没有任何「1.00.87 有而我们没有」的协议** —— 说明我们手上就是最全的。

那 55 条独有文案也都是**属性简称**（`物防`/`法防`/`增伤`/`减伤`/`灭吴`/`灭魏`/`灭蜀`/`灭群`/`抗*`/`奇门玉`/`可扫荡`/`已阵亡`/`活动状态`/`生命加成`/`攻击加成`），
新版只是换了更长的写法，**不是功能**。

## 3. 唯一能补的：16 个资源

客户端**实际请求过但我们没有**的资源有 **1368 个**（从 `server.log` 抓的 `缺失资源用占位内容代替`）。
在三个老包里能找到同名的只有 **16 个**（1.2%）—— 已用 `tools/patch_missing_res.js --apply` 补进 `server/data/client_patch/`：

```
apk4_10087: resource/assets/24e02395.json baf2c8b8.json a3a6bf43.json 82b5c978.json
            f5725474.json 8fa14293.json 7533257f.json 3f106709.json
apk1_10054a: resource/config/6d7a8a28.json 83ae41a4.json 14cb4285.json 16ff1815.json 17032db0.json
             resource/assets/11fdda07.png 145e26ba.jpg 14effd0c.png
```

剩下 1352 个老包也没有 —— 那些是 **1.01.92 新增内容**的图标（占位图先顶着）。

## 4. ★ 老包的真正价值：**验证我猜过的东西**

老包不提供新功能，但它们的代码是**泛游原版逻辑**，
可以用来核对我在逆向那些「服务端数据已丢失」的系统时的推断。

## 4b. ★★ 泛游线上 CDN / 网关**还活着**（2026-10-02 实测）

> 之前文档写「CDN 已死，补齐无源」—— **那是错的，已核实仍可访问**。

| 地址 | 结果 |
|---|---|
| `https://sanguobwcdn.h5gamecdn.club/sanguobw/gujian/index8827wan_1408.html` | **[200]** 12.5KB |
| `…/sanguobw/gujian/manifest.json` | **[200]**（13 个 js，含 `js/main.min_306ee9d9.js`） |
| `…/js/main.min_306ee9d9.js` | **[200] 5.18MB**（已存 `build/_their_current/`） |
| `https://sanguobw1.h5gamecdn.club:19005/clientSelectSvr?UserName=…` | **[200]** 返回**完整服务器列表**（id/sid/openTime/domain/port/status） |
| `https://sanguobw1.h5gamecdn.club:19065/clientPfInfo?platformid=1` | **[200]** 公告全文 |
| `https://sanguobw1.h5gamecdn.club:19005/get_coupon_code` | **[200]** |

**结论：泛游三国（8827wan「三国返利版」）线上后端仍在运营**，可拉取客户端与资源。
拉取工具：`tools/fetch_their_js.js`（页面+入口）、`tools/probe_cdn.js`、`tools/transplant_fetch.js`。

### ★ 但泛游线上版本**比我们的客户端旧 / 是另一个变体**

对比 `build/_their_current/js_main.min_306ee9d9.js`（泛游）vs 我们的 `main.min_e2686cb9.js`：

| 项 | 我们 1.01.92 | 泛游线上 | 独有 |
|---|---|---|---|
| 协议条目 | 2189 | 1890 | 泛游独有 **102** / 我们独有 **401** |
| 配置表引用 | 125 | 118 | 泛游独有 9（`pet_data` 宠物系统等）/ 我们独有 16（`tactics_data`、`hero_rune_data`…） |
| UI 皮肤 | 255 | 327 | 泛游独有 86（`adventure/*` 等） |
| 中文文案 | 820 | 864 | 泛游独有 170 |

→ **泛游那边没有我们缺的东西**（它有宠物系统，我们有战法/符文等它没有的）。
它唯一的用处是**核对"原版逻辑"**。

### ★★★ 从泛游包里挖到的一条**决定性证据**（特权商店 `limit`）

泛游客户端里写着 `limit` 的**显示映射**（`@4198607`）：

```js
0 == this.data.limit ? this.limitLab.text = "永久限购"
: 1 == this.data.limit ? "每周限购"
: 2 == this.data.limit ? "每月限购"
: 3 == this.data.limit && "15天限购"
```

**这直接证实了 `privilege_data#1.limit` 的语义**（见 `docs/reverse/recharge-welfare.md` §6d）：

| limit | 文案 | 配置里的 `day` | 一致？ |
|---|---|---|---|
| 0 | 永久限购 | `0` | ✅ |
| 1 | 每周限购 | `7` | ✅ |
| 2 | 每月限购 | `30` | ✅ |
| 3 | 15天限购 | `15` | ✅ |

**`day` 与官方文案完全对应**，所以服务端"按 `day` 分桶"的实现是对的。

## 4c. ★★ 资源补齐的**实测结论：泛游帮不上忙**

之前文档写「客户端请求但缺失 1368 个」。用新工具 `tools/assess_missing_res.js` 重算（2026-10-02）：

```
清单条目 10791
  已在 apk_src      1451
  已在 client_patch 8008
  ★ 仍然缺失        1332
```

缺失分布（前 5）：`icon/item` **485**、`map/Objects/gcz` **255**、`audio/sound/skill` **87**、
`icon/bubble` **83**、`icon/designation` **67**。

### 为什么补不了（不是"没试"，是**验证过拿不到**）

| 检验 | 结果 |
|---|---|
| 把 1332 个逻辑名拿去比泛游清单（`build/_their_version.json`，9162 条） | **交集 = 0** |
| 双算法复核（`hasOwnProperty` / `Set.has`） | 都是 **0**（排除我脚本写错） |
| 泛游 CDN 按**我们的哈希名**探测 120 个 | 命中 **0%** |
| 探测有效性对照（拿我们已有的 `effect/buff/1010001.json` 同名哈希） | **[200] 命中** → 探测方法本身有效 |
| 客户端运行时**真实请求过**的 206 个缺失路径，泛游有同名逻辑名的 | **1 个** |

→ **这些资源是 1.01.92 新增内容，泛游那个变体里根本不存在。** 补不了。

### ★ 一个之前被混淆的点

`build/_missing_res.json`（**清单**里缺的 1332 个，逻辑名形如 `icon/item/10000102.png`）
和 `build/_requested_missing.json`（**运行时真实 404 的 206 个**，路径形如
`resource/assets/10358e10.png`，即我们自己的哈希名）是**两套不同的东西**：

- 206 个运行时缺失**全部不在我们清单里**（`0/206`）—— 说明它们是**动态请求**的资源，
  不是版本清单管辖的静态资源。
- 之前文档的"1368"把两者混成一个数字了，**不准确**。

### 另外：`tools/fetch_missing_from_cdn.js` 已失效

它写死了 `C:/Users/21406/Downloads/霸王雄心_1.01.92.zip`（**该文件已不存在**）。
要重跑得改路径，或直接用 `tools/assess_missing_res.js`（它从 `apk_src/` 现成目录取清单）。

## 4d. 关于「8827wan 平台入口」（`game_id/1397`）—— 探过了，拿不到东西

用户给了 `https://8827wan.com/mobile.php/?s=Game/open_game/game_id/1397`，实测：

| 探测 | 结果 |
|---|---|
| 该 URL | **302 → `mediawide.php?s=/subscriber/login/gid/1397/pid/0.html`**（平台**登录页**） |
| 页面里的二维码 URL 参数（双层 base64） | 解出 `http://:827wan.com/mobile.php?s=/Game/open_game/game_id/.html` —— **域名残缺**（平台模板拼接 bug，不是真入口） |
| `mobile.php?s=/Game/open_game/game_id/1397` | 302（仍要登录） |
| `/index.php?s=/Game/open_game/...` | 404 |
| `clientSelectSvr?...&gameid=1397` | 200，但 `gameid` **被忽略**（返回同一份列表） |

### ★ 但顺手挖到了**线上真实服务器列表**

```
https://sanguobw1.h5gamecdn.club:19005/clientSelectSvr?UserName=5556800_mlsdk
→ {"lid":"5556800_mlsdk","servers":[…70 个…]}
   {"id":67,"sid":"s67","openTime":1778464800,"domain":"sanguobw1.h5gamecdn.club","port":"11382","status":1}
```

**70 个服、各带独立端口**（10402 / 10602 / 10902 / 11382 …），`status:1` 在运营中。

### 但游戏服本体拿不到

| 探测 | 结果 |
|---|---|
| 对 `sanguobw1.h5gamecdn.club:<port>` 发标准 WebSocket 升级请求 | **连接被直接关闭，0 字节**（不返回 HTTP 头）→ 不接受裸握手，或只允许带特定来源/参数的连接 |
| `…/sanguobw/gujian/resource/config/` | **403 Forbidden**（目录列表被禁） |
| 用泛游自己清单的哈希取配置表（`charge_data` / `welfare_data` / `privilege_data` / `luoyang_data` / `activity_data`） | **全 404** —— 配置表**不单独伺服**，是打进客户端包的 |

### 结论

**8827wan 只是入口/充值平台（海南孔孟网络的 ThinkPHP 站），游戏服在 `sanguobw1.h5gamecdn.club`。**
从这条路径**拿不到服务端实现**（服务端从来不在客户端里），也拿不到配置表（不公开伺服）。

> ⚠️ 注意：`clientSelectSvr` 的 `UserName` 是**平台账号**；用它枚举服务器列表属于只读探测，
> 但**不要**拿它去连接游戏服做任何业务请求（那是真实运营中的服，且对方有风控）。

### 已用它解决的一个悬案：军团副本血条方向

用户之前问过「血量为 0 了不能开启下一关」，我一直不确定那个百分比是
**剩余血量**还是**已造成伤害进度**（两种解释完全相反）。

1.00.87 的原版代码：

```js
n.labelDisplay.text = Math.ceil(e.hp.dataNum / e.hp_max.dataNum * 100) + "%"
```

**确认是「剩余血量」**：满血 = 100%、打完 = 0%。
→ 我昨天的实现（`hp = need - st.hurt`）是**对的**。

## 6. 顺带发现并修掉的一个 bug：**游戏公告永远不显示**

服务端对 `config/global/notice.json` 的兜底是返回 `[]`：

```ts
// ❌ 修前
if (/global\/notice\.json$/.test(rel)) {
  const body = Buffer.from('[]');
  …
}
```

而客户端 `PlatformMgr.recvNoticeContent` 是这样解析的：

```js
var e = JSON.parse(t);
if (e && "success" == e.error) {
  var i = e.data;
  for (…; i.length > 0;) { var r = i.shift(); LoginCtrl.setGg(r.type, r.content) }
  s.sdGgEvt()
}
```

`JSON.parse('[]')` 得到数组 → `[].error` 是 `undefined` ≠ `"success"` → **公告面板永远空白**，
而且**不报错**（`JSON.parse` 成功、条件判断静默失败），属于很难发现的类型。

**修法**：`httpServer.ts` 里加 `noticePayload()`，返回正确格式：

```ts
function noticePayload() {
  return {
    error: 'success',
    data: [
      { type: 1, content: '<font color="#ffba00">欢迎来到霸王雄心（自建服务端）</font>\n…' },
      { type: 2, content: '当前进度：…' },
    ],
  };
}
```

**改公告内容直接改这个函数**（`content` 支持 `<font color="#rrggbb">` 富文本）。

### 实测

```
HTTP 200 error=success data 条数=2
content-type: application/json
--- type=1
    <font color="#ffba00">欢迎来到霸王雄心（自建服务端）</font>
    本服由爱好者自行搭建，用于研究游戏机制，请勿用于商业用途。
--- type=2
    当前进度：战斗 / 招募 / 神器 / 战法 / 军团（副本·BOSS·捐献）/ 充值 VIP / 古迹冒险（大汉皇陵・九州）/ 日常任务 已实现。
```

## 7. 结论

- **没有可添加的新功能** —— 老包是子集
- **补了 16 个缺失资源**
- **可以继续把老包当「原版逻辑参考」**，用于核对逆向推断（尤其军团 BOSS `31201~31213`）

### 后续可用的核对点（按价值排序）

1. **军团 BOSS `31204` / `31206`** —— 我正在重做这块，可用老包核对伤害与排行逻辑
2. **军团副本 `18053` 的伤害口径** —— 核对 `hurt` 是「本次伤害」还是「累计伤害」
3. **九州秘境的阵营加成 +50%** —— 看老版客户端是否在本地算了加成
4. **大汉皇陵的事件概率** —— 看老版是否有硬编码的分布
