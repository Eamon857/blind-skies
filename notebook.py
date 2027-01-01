"""Build the self-contained Python runner and Colab notebook from this directory."""
import base64
import gzip
import hashlib
import json
from pathlib import Path
import textwrap

HERE = Path(__file__).resolve().parent
# The room tests request the landing page and engine. They never
# launch a browser, so they need no other front-end files or project metadata.
FILES = (
    'engine.mjs', 'bot.mjs', 'server.mjs', 'sim.mjs',
    'engine.test.mjs', 'bot.test.mjs', 'server.test.mjs', 'index.html',
)

INTRO = """# 盲空　·　八组空战推演

在 Colab 选择 **CPU** 运行时，然后选择 **全部运行**。默认每组 100 局，共 800 局。先检查规则、电脑对手和好友房，全部通过后才开始模拟。

| 模式 | 行动顺序 | 每人发数 | 组数 |
|:--|:--|:--|--:|
| 经典 | 同时或轮流 | 1、3 或 5 | 6 |
| 心战 | 同时 | 3 | 1 |
| 战术 | 同时 | 3 | 1 |

每组复用相同的初始布阵序列。保留相同的随机种子可复现实验，更改种子可检验结论对开局的敏感度。默认双方使用高手策略，选中 `casual` 可切换成普通策略。"""

SETUP = """#@title 实验设置
games = 100  #@param {type:"integer"}
seed = 20261231  #@param {type:"integer"}
casual = False  #@param {type:"boolean"}
"""

DETAIL = """## 执行环境

笔记本内置压缩的源码副本，只向临时目录解包。无需挂载 Google Drive、上传项目或安装 npm 包。好友房测试只访问当前机器的回环地址，测试结束后关闭。

优先使用现有 Node.js 18.18 或更高版本。缺少合适版本时，脚本会从 [Node.js 官方发行目录](https://nodejs.org/dist/v22.24.0/) 下载对应平台的 Node.js 22.24.0，核对[官方校验值](https://nodejs.org/dist/v22.24.0/SHASUMS256.txt)，再临时使用其中的 node 程序。只有这一步需要外网。"""

READOUT = """## 怎么看结果

- **节奏**　同时模式两人齐射算一轮，轮流模式每人行动各算一轮。比较两类模式时要换算成每人行动次数。P90 表示至少九成对局在这个轮数内结束。
- **先手和领先**　轮流模式由席一先手。先击落胜率只统计首次发生击落时恰好一方得手的对局，要一起看可比较局数。
- **技能**　两名电脑玩家的使用次数合计。反击触发率等于实际反击次数除以护航次数，未使用时显示横线。

这份实验只反映当前电脑策略。胜率接近不能证明真人对战已经平衡，模拟轮数也不能直接换算成真人用时。"""

# These definitions are shared, byte for byte, between the notebook and CLI.
RUNTIME = '''
import base64
import gzip
import hashlib
import json
import platform
import shutil
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path

# https://nodejs.org/dist/v22.24.0/SHASUMS256.txt
NODE_SHA256 = {
    "linux-x64": "d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2",
    "linux-arm64": "2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152",
    "darwin-x64": "69056ebc84cffca68420333923a49f5add99040b42d3245d72d55f21b0f09322",
    "darwin-arm64": "f9ae3f7a1f6b2824904a30a5c9bb0b9cd9ef0d8fbc1f1c9545adaa5bc8f071b8",
}


def find_node(folder):
    existing = shutil.which("node")
    if existing:
        try:
            version = subprocess.check_output([existing, "--version"], text=True, timeout=10)
            if tuple(map(int, version.strip().lstrip("v").split(".")[:2])) >= (18, 18):
                return str(Path(existing).absolute())
        except (OSError, subprocess.SubprocessError, ValueError):
            pass

    machine = platform.machine().lower()
    arch = {"x86_64":"x64", "amd64":"x64", "aarch64":"arm64"}.get(machine, machine)
    target = platform.system().lower() + "-" + arch
    if target not in NODE_SHA256:
        raise RuntimeError("此平台请先安装 Node.js 18.18 或更高版本。")
    print("准备临时 Node.js 22.24.0 · " + target, flush=True)
    name = "node-v22.24.0-" + target
    archive = folder / (name + ".tar.xz")
    url = "https://nodejs.org/dist/v22.24.0/" + archive.name
    with urllib.request.urlopen(url, timeout=90) as source, archive.open("wb") as destination:
        shutil.copyfileobj(source, destination)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != NODE_SHA256[target]:
        raise RuntimeError("Node.js 下载内容校验失败，已停止运行。")
    executable = folder / "node"
    with tarfile.open(archive, "r:xz") as tar:
        entry = tar.getmember(name + "/bin/node")
        if not entry.isfile():
            raise RuntimeError("Node.js 发行包缺少可执行文件。")
        with tar.extractfile(entry) as source, executable.open("wb") as destination:
            shutil.copyfileobj(source, destination)
    executable.chmod(0o700)
    return str(executable)


def run_command(folder, node, *args):
    print("› node", *args, flush=True)
    # Forward subprocess output explicitly, including inside Jupyter.
    with subprocess.Popen([node, *args], cwd=folder, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, encoding="utf-8") as process:
        for line in process.stdout:
            print(line, end="", flush=True)
        if process.wait():
            raise RuntimeError("这一步未通过，请查看上方错误信息。")


def run(games=100, seed=20261231, casual=False):
    if type(games) is not int or games < 1:
        raise ValueError("每组局数必须是正整数。")
    if type(seed) is not int or not 0 <= seed <= 4294967295:
        raise ValueError("种子必须是 0 至 4294967295 之间的整数。")
    data = gzip.decompress(base64.b64decode(BUNDLE, validate=True))
    if hashlib.sha256(data).hexdigest() != SOURCE_SHA256:
        raise RuntimeError("内置源码损坏，请重新获取笔记本或脚本。")
    files = json.loads(data)
    if set(files) != set(FILES):
        raise RuntimeError("内置文件清单不匹配。")
    start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="blind-skies-") as tmp:
        folder = Path(tmp).resolve()
        for name in FILES:
            (folder / name).write_bytes(files[name].encode("utf-8"))
        node = find_node(folder)
        version = subprocess.check_output([node, "--version"], text=True).strip()
        print(f"盲空  /  Node.js {version}  /  源码 {SOURCE_SHA256[:12]}", flush=True)
        run_command(folder, node, "--test", "engine.test.mjs", "bot.test.mjs", "server.test.mjs")
        print(f"三套测试已通过，开始模拟 {games} × 8 局。", flush=True)
        params = [str(games)] if seed == 20261231 else [str(games), str(seed)]
        if casual:
            params.append("--casual")
        run_command(folder, node, "sim.mjs", *params)
    print(f"完成 {games * 8} 局，用时 {time.monotonic() - start:.1f} 秒。已清理临时目录。")
'''

CLI = '''
if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="盲空 · 检查规则、AI 和好友房，再运行八组模拟")
    parser.add_argument("games", nargs="?", type=int, default=100, help="每组局数，默认 100")
    parser.add_argument("--seed", type=int, default=20261231, help="随机种子，默认 20261231")
    parser.add_argument("--casual", action="store_true", help="使用普通 AI 策略")
    options = parser.parse_args()
    run(options.games, options.seed, options.casual)
'''


def cell(key, source, code=False, fold=False):
    meta = {"id": key}
    if fold:
        meta.update({"cellView": "form", "jupyter": {"source_hidden": True}})
    result = {"id": key, "metadata": meta, "source": source.splitlines(keepends=True),
              "cell_type": "code" if code else "markdown"}
    if code:
        result.update({"outputs": [], "execution_count": None})
    return result


def build():
    files = {name: (HERE / name).read_bytes().decode("utf-8") for name in FILES}
    data = json.dumps(files, ensure_ascii=False, separators=(',', ':')).encode("utf-8")
    digest = hashlib.sha256(data).hexdigest()
    packed = base64.b64encode(gzip.compress(data, mtime=0)).decode("ascii")
    bundle = (f'FILES = {FILES!r}\nSOURCE_SHA256 = "{digest}"\nBUNDLE = (\n'
              + ''.join(f'    "{line}"\n' for line in textwrap.wrap(packed, 100)) + ')\n')
    source = RUNTIME + '\n' + bundle
    notebook = {
        "nbformat": 4, "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"},
            "language_info": {"name": "python"},
            "colab": {"name": "BlindSkies.ipynb", "provenance": []},
        },
        "cells": [
            cell("overview", INTRO), cell("settings", SETUP, code=True),
            cell("environment", DETAIL),
            cell("snapshot", '#@title 内置测试程序与源码副本\n' + source, code=True, fold=True),
            cell("run", 'run(games, seed, casual)\n', code=True), cell("reading", READOUT),
        ],
    }
    script = ('#!/usr/bin/env python3\n"""盲空 CPU 模拟。由 notebook.py 生成，运行 python3 colab_run.py [每组局数] [--seed 种子]。"""\n'
              + source + CLI)
    compile(script, "colab_run.py", "exec")
    (HERE / 'colab_run.py').write_text(script, encoding='utf-8')
    (HERE / 'BlindSkies.ipynb').write_text(
        json.dumps(notebook, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f"已生成 BlindSkies.ipynb 和 colab_run.py，共 {len(FILES)} 份文件，源码 {digest[:12]}")


if __name__ == '__main__':
    build()
