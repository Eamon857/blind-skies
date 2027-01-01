#!/bin/zsh
cd "$(dirname "$0")" || exit 1
if command -v node >/dev/null; then
  exec node server.mjs
elif [[ -x /Applications/ChatGPT.app/Contents/Resources/node ]]; then
  exec /Applications/ChatGPT.app/Contents/Resources/node server.mjs
else
  echo "请安装 Node.js 22 或更新版本。单机和同屏双人可直接打开盲空.html。"
  read -r "?回车退出"
fi
