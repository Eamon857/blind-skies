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
