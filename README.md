<div align="center">

<a href="https://blind-skies.onrender.com/"><img width="100%" src="docs/images/play.jpg" alt="盲空 · BLIND SKIES · 打开《盲空》"></a>

### [▶ 打开《盲空》](https://blind-skies.onrender.com/)

**双人空战推理棋　·　好友联机 / 同屏轮流 / 人机练习**

点「好友房」建房，把邀请链接发给对手。想先试一局，选「人机练习」直接布阵。

</div>

## 开雷达之前，先看看自己的机翼

第 9 回合。敌方 **G3、H3、F4、F5** 都中了弹。你把雷达对准 G4，想知道青色方框里总共有几格机身。

雷达是双向的。对手也能读到你在同一片空域占了几格。**看右下角，对手会读到几格？**

<p align="center"><img width="100%" src="docs/images/radar.jpg" alt="第九回合的实机战报。左侧雷达覆盖 F3 到 H5，右下角为自己的三架飞机。"></p>

<details>
<summary><strong>核对雷达读数</strong></summary>

**2 格。** 看你那架橙色轰炸机，右翼正好伸进了 F4 和 G4。对方只能看到数字，具体是哪两格还要自己猜。已经被击中的机体也计入雷达读数。

每扫一次，就少打一炮。要是你已经猜出了敌机朝向，这一轮也可以直接打三发。

</details>

## 把两架小飞机藏成一架大的

在 **9 × 9** 的天空里，放下侦察机、战斗机和轰炸机。它们可以紧贴、可以旋转，不能重叠。击中机头也别停，打完一架飞机的全部格子才算击落。先击落对方三架飞机的一方获胜，同轮全灭则打平。

<p align="center"><img width="100%" src="docs/images/place.jpg" alt="实机布阵。轰炸机占十格，侦察机占五格，战斗机占六格。"></p>

- **经典模式**　像在方格纸上玩一样。每轮 1、3 或 5 发，同时揭晓或轮流开火。
- **心战模式**　第一局推荐。五发冒险扫射一旦打空就停。猜不准时，先用双向雷达换情报。
- **战术模式**　侦察机能鉴别两处命中是否属于同一架飞机，战斗机能护航反击，轰炸机能分两路扫射。

**[去布阵 →](https://blind-skies.onrender.com/)**　点「标记」可以在 A、B 两张草稿上试摆敌机。打完倒回去看，找出自己从哪一炮开始猜错。首次打开可能需要等服务器唤醒。

<details>
<summary>本地运行、离线单文件版与开发工具</summary>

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

</details>

---

<p align="center">换一桌　·　<a href="https://github.com/Eamon857/dead-spin">空膛加注 · 吹牛抓鬼</a>　 / 　<a href="https://github.com/Eamon857/turn-the-wick">拨灯见鬼 · 暗牌竞价</a></p>
