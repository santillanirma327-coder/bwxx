@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未找到 node，请先安装 Node.js 22.6 或更高版本: https://nodejs.org/
  pause
  exit /b 1
)

echo ============================================
echo   霸王雄心 服务端 启动中...
echo   配置: config.json   存档: data\save\game.db
echo   按 Ctrl+C 停止（会自动保存存档）
echo ============================================
echo.

node src\main.ts
pause
