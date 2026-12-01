#!/bin/sh
# macOS / Linux 启动脚本：3D 版必须走 http，不能 file:// 直开
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "没找到 Node.js，请先安装：https://nodejs.org/"
  echo "或者改用：python3 -m http.server 8123"
  exit 1
fi

node serve.js 8123 &
server_pid=$!
sleep 1

if command -v open >/dev/null 2>&1; then
  open "http://127.0.0.1:8123/"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "http://127.0.0.1:8123/"
else
  echo "浏览器请手动打开：http://127.0.0.1:8123/"
fi

trap 'kill $server_pid 2>/dev/null' INT TERM
wait $server_pid
