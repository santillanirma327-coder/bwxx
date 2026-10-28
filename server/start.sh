#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未找到 node，请先安装 Node.js 24.x" >&2
  exit 1
fi

echo "============================================"
echo "  霸王雄心 服务端 启动中..."
echo "  配置: config.json   存档: data/save/game.db"
echo "  按 Ctrl+C 停止（会自动保存存档）"
echo "============================================"
echo

node tools/checkEnvironment.cjs
exec node src/start.mjs
