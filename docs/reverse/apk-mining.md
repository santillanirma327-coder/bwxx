# 霸王雄心.apk 挖掘结论

> 包：`霸王雄心.apk`（45.3 MB，2026-10-01）—— **官方正式包**，
> 服务端域名 `shiyuegame.com`（诗悦），不是我们现在的 `h5gamecdn.club`（8827wan 渠道）。

## 1. 版本：APK **比我们在用的旧**

| | APK | 我们在用（`apk_src`） |
|---|---|---|
| main bundle | `main.min_b2207529.js`（4.23 MB） | `main.min_e2686cb9.js`（5.50 MB） |
| `currentVersion` | **1.00.54** | **1.01.92** |
| 协议表条数 | **748** | **1228** |
| 独有协议 | 1 条（`11076`） | **481 条** |

**结论**：APK 是旧版（v1.00.54），拿不到新功能代码。我们现用的客户端更新更全。

## 2. ★ 但 APK 里的**资源文件**很有用

APK 自带 `assets/game/resource/` 共 **1016 个文件**（解出到 `build/_apk_game_assets/`，
去掉了目录前缀，扁平放在 `assets/` `config/` `channelres/` 三个子目录）。

对比我们的 CDN 资源包（`apk_src/assets/game/resource`，1371 个 hash）：

| | 数量 |
|---|---|
| 仅 APK 有 | **375 个**（181 json + 170 png + 24 jpg） |
| 两边都有 | 580 个 |

这解释了客户端一直报的「缺失资源用占位内容代替」—— **那些文件在 APK 里有真货**。

### 已实现：APK 资源兜底

`server/src/http/httpServer.ts` 的资源查找现在是三级：

```
1. 主资源目录      apk_src/assets/game/            （最新，v1.01.92）
2. 补丁覆盖目录    server/data/client_patch/        （build_client.js 写入的改造版）
3. ★ APK 兜底      build/_apk_game_assets/          （新增，按 hash 文件名在 assets/config/channelres 里找）
4. 占位内容        （最后手段，空 json / 空白图 / 合成地图）
```

配置项：`server/src/core/config.ts` 的 `apkFallbackRoot`（默认 `../build/_apk_game_assets`，
可用环境变量 `APK_FALLBACK_ROOT` 覆盖）。

**实测**（`tools/verify_apk_fallback.js`）：

```
resource/assets/11fdda07.png   HTTP 200  148,933 B   ← 真图（之前 70B 空白占位）
resource/assets/145e26ba.jpg   HTTP 200  216,618 B
resource/config/16ff1815.json  HTTP 200    8,545 B   ← 真配置（之前 76B 空对象）
resource/config/17032db0.json  HTTP 200      908 B
resource/config/14cb4285.json  HTTP 200    1,777 B
```

8 个抽样里 6 个命中真文件；2 个仍 404 的是 APK 本身也没有的（连它都没有）。

> 注意：APK 的资源是 **v1.00.54** 的，比 CDN 的 v1.01.92 旧。
> 由于 CDN 优先级更高，**只有 CDN 缺失时才用 APK 的**，不会把新资源覆盖成旧的。
> 但对于那些「CDN 完全没有」的文件，用旧版的比用空白占位好得多。

## 3. 没用的部分

- **服务端代码**：APK 里没有（`assets/gp_sdk_plugin.apk` 是渠道 SDK，`classes.dex` 是原生启动器）
- **新功能**：APK 版本更旧，没有我们缺的功能
- **音频**：客户端报缺的 6 个 `.m4a` 音效，APK 里也没有

## 4. 相关工具

| 工具 | 用途 |
|---|---|
| `tools/compare_apk_resources.js` | 对比 APK 与 CDN 的资源 hash，列出仅 APK 有的 |
| `tools/verify_apk_fallback.js` | 抽样请求，验证兜底是否返回真文件 |
