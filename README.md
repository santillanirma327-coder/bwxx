# 霸王雄心 BWXX Unified

基于 1.01.92 原生 H5 客户端的本地兼容服务端，使用 TypeScript、Node.js 内置 SQLite 和 WebSocket。长期目标是优先补齐 8827 已有内容并逐步达到相近可玩性；当前仍在修复和验证，不能视为全游戏完成。

## 仓库与开发入口

- 主仓库：<https://gitee.com/zhang99034/bwxx.git>，日常分支 `main`。
- 本机工作目录：`D:\AI_project\bwxx-unified`。后续从 Gitee 获取代码、修改、验证、提交和推送。
- 当前工作状态和唯一实施流水：[docs/项目评估与实施计划.md](docs/项目评估与实施计划.md)，先读顶部最新记录。
- 新对话直接复制：[docs/继续开发提示词.md](docs/继续开发提示词.md)。
- 开发、验证、工具与隔离规则：[docs/开发与验证.md](docs/开发与验证.md)。
- 多人和多套 AI 的分支、文件边界与合并规则：[docs/协作规范.md](docs/协作规范.md)。
- 清理范围、可恢复备份和交付验证：[docs/仓库整理与交付.md](docs/仓库整理与交付.md)。

## 首次运行

本轮使用 **Node.js v24.22.1**；新机器建议安装 Node.js 24。服务端无第三方运行依赖，无需下载 `node_modules`。

```powershell
git clone https://gitee.com/zhang99034/bwxx.git
cd bwxx\server
node src/main.ts
```

浏览器打开 `http://127.0.0.1:9000/sgh5/formal/mling/mini/index.html`。HTTP 默认 9000，WebSocket 默认 9001；数据库首次启动自动创建于 `server/data/save/game.db`。Windows 也可运行 `server/start.cmd`，类 Unix 环境可运行 `bash server/start.sh`。

`server/config.json` 是可运行的本地配置；环境变量优先。对外部署前通过 `GM_KEY` 设置自己的管理口令，仓库中的默认口令仅用于本机开发。真实凭据不得写入提交或远端 URL。

## 自动回归

在 `server/` 下执行：

```powershell
node --test tests/*.test.ts
# 可离线重新生成隔离客户端；不依赖服务启动
node tools/prepareAcceptanceClient.mjs --offline
```

在线验收必须使用隔离 HTTP19000 / WS19001 和独立数据库，详见开发文档。单元测试通过不等同原生界面和真实玩法全部通过。

## 目录与必要资产

| 路径 | 用途 |
|---|---|
| `server/src/` | 当前 TypeScript 服务端 |
| `server/tests/`、`server/tools/` | 单元回归、协议和原生浏览器验收、客户端补丁 |
| `server/data/config/`、`local-gameplay/`、`protocol/`、`placeholders/` | 数值表、本地集中规则、运行协议和最后兜底素材 |
| `client/` | 原生 H5 入口、引擎与已修复客户端 |
| `resources-merged/` | HTTP 的 APK 真实资源兜底；运行依赖，不能当缓存删除 |
| `server/data/acceptance-client/` | 隔离端口覆盖的主 JS 和列表配置；现有测试直接引用 |
| `protocol/` | 协议源表；修改时须核对服务实际读取的 `server/data/protocol/` |
| `reference/third-party/` | 本地与 8827 可读客户端、协议和历史玩法证据 |
| `reference/python-server/` | 旧 Python 实现源码，仅供机制比对，不是启动入口 |
| `tools/` | 离线逆向、资源修复和文档自检 |
| `docs/reverse/` | 独有协议、配置和战报消费规格 |

账号数据库、认证抓包、日志、截图、缓存和验收输出保留本地或外部备份，由 `.gitignore` 排除。**没有清空账号池**；新 clone 不携带旧账号。

## 日常同步

多人协作时不要直接在 `main` 上并行开发。先读 [协作规范](docs/协作规范.md)，每个协作者使用自己的 `work/<协作者>-<主题>` 分支，验证后通过合并请求或主协作者合并回 `main`；`main` 只保留已合并并复验的代码。

```powershell
git status --short
git remote -v
git pull --ff-only origin main
# 修改、验证，并更新唯一流水
git diff --check
git add <本次相关文件>
git commit -m "说明本次修改"
git push origin main
```

同步前先检查未提交改动；禁止硬重置、强推或覆盖别人提交。只提交本次已核对的改动，不上传存档与凭据。旧项目 `D:\AI_project\codex\bwxx` 不属于本仓库工作范围。
