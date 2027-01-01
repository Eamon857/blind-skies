#!/usr/bin/env python3
"""盲空 CPU 模拟。由 notebook.py 生成，运行 python3 colab_run.py [每组局数] [--seed 种子]。"""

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

FILES = ('engine.mjs', 'bot.mjs', 'server.mjs', 'sim.mjs', 'engine.test.mjs', 'bot.test.mjs', 'server.test.mjs', 'index.html')
SOURCE_SHA256 = "d202da60f072e3cf0a042370eb4f6479777e3396b81217146217e1abe2b33026"
BUNDLE = (
    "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"
)

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="盲空 · 检查规则、AI 和好友房，再运行八组模拟")
    parser.add_argument("games", nargs="?", type=int, default=100, help="每组局数，默认 100")
    parser.add_argument("--seed", type=int, default=20261231, help="随机种子，默认 20261231")
    parser.add_argument("--casual", action="store_true", help="使用普通 AI 策略")
    options = parser.parse_args()
    run(options.games, options.seed, options.casual)
