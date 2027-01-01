# 盲空 · Blind Skies

双人空战推理棋。手机浏览器选择「好友房」，创建房间并点房间号复制链接。另一人打开链接后点「加入房间」。双方各自布阵，每架飞机的所有格子都被击中后才算击落。

## 运行

使用 Node.js 22 或更高版本，无需安装依赖。

```sh
node --test engine.test.mjs bot.test.mjs server.test.mjs
node server.mjs
```

端口读取 PORT，默认 4399。HOST 默认 0.0.0.0。健康检查路径为 /health。

## 部署

Render Web Service 使用单个 Node 实例。构建时执行上述测试，启动时执行 node server.mjs。所有房间保存在进程内存中。双方均无请求 30 分钟、任一方退出、服务重启或重新部署都会清除相应对局。刷新同一标签页时，可以恢复本人已提交的操作。

## 离线版和开发工具

在仓库根目录运行 `npm install --no-save --package-lock=false vite@6 @playwright/test@1.66.1`，再执行 `node offline.mjs` 生成单文件版 `盲空.html`。浏览器检查默认使用本机 Google Chrome，可分别运行 `node browser-check.mjs`、`node visual-check.mjs` 和 `node online-check.mjs <自己的服务地址>`。

[Colab 笔记本](BlindSkies.ipynb) 可单独运行。修改规则后，执行 `python3 notebook.py` 更新笔记本和模拟脚本。也可以直接使用 `node sim.mjs 100 20270101` 在本机模拟。
