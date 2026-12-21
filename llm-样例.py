#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""llm-样例.py —— 让控制台的「AI 找位置」「AI 诊断」等入口能用的最小模型脚本（无第三方库）

用法：python llm-样例.py --system "<规则>" --file <候选清单.txt> "<用户说的话>"

配置三选一（改完把本文件改名成 llm.py 放控制台同一目录，或在 ai.json 里指向它）：

路线一【本地大模型，零 key 零联网】推荐有显卡/内存够的机器：
    1) 装 Ollama（https://ollama.com），装好后命令行：  ollama pull qwen2.5:7b
    2) 设环境变量：
       Windows 命令行临时设：  set LLM_BASE_URL=http://127.0.0.1:11434/v1
                               set LLM_MODEL=qwen2.5:7b
       PowerShell 临时设：     $env:LLM_BASE_URL="http://127.0.0.1:11434/v1"
                               $env:LLM_MODEL="qwen2.5:7b"
       永久设置：系统设置 → 环境变量 → 新建上面两条
    3) 本路线 LLM_API_KEY 随便填个非空值（本地不校验），如  ollama
    · 换模型：ollama pull llama3.1:8b / qwen2.5:14b（越大数据越够，速度越慢）
    · LM Studio / LocalAI 等 OpenAI 兼容本地端同理，只改 LLM_BASE_URL 和 LLM_MODEL

路线二【免费在线 key】：
    1) 在你选定的开放平台注册并建一个 API key（服务商自选，工具不指定）
    2) 设环境变量：
       set LLM_API_KEY=你的key
       （可选）set LLM_BASE_URL=<该平台的 OpenAI 兼容地址>
       （可选）set LLM_MODEL=<平台模型名>

路线三【任意 OpenAI 兼容的在线服务】（DeepSeek / 通义 / Kimi / 自建网关都行）：
    set LLM_API_KEY=你的key
    set LLM_BASE_URL=https://api.deepseek.com/v1        （示例：DeepSeek）
    set LLM_MODEL=deepseek-chat

· 本脚本零依赖（只用 Python 标准库），免费档 429/503 自动回落备用模型。
· key 只存在你自己电脑的环境变量里，不进任何文件、不进发布包。
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> None:
    ap = argparse.ArgumentParser(description="最小模型调用脚本，供控制台 AI 入口使用")
    ap.add_argument("--system", default="", help="系统提示词（规则）")
    ap.add_argument("--file", default="", help="要一起塞给模型的文本文件，如候选清单")
    ap.add_argument("prompt", nargs="?", default="", help="用户说的话")
    a = ap.parse_args()

    base = os.environ.get("LLM_BASE_URL", "").rstrip("/")
    model = os.environ.get("LLM_MODEL", "").strip()
    key = os.environ.get("LLM_API_KEY", "").strip()

    # 什么都没配：猜本地 Ollama 在不在，在就走默认本地路线
    if not base and not key:
        try:
            with urllib.request.urlopen("http://127.0.0.1:11434/api/version", timeout=3) as r:
                if r.status == 200:
                    base = "http://127.0.0.1:11434/v1"
        except Exception:
            pass
        if not base:
            sys.exit("还没配模型：见本文件开头说明（三条路线任选其一：本地 Ollama / 免费在线 key / 任意 OpenAI 兼容服务）")
    if not key:
        key = "ollama"  # 本地端不校验 key，但 HTTP 头需要一个非空 Bearer
    if not model:
        model = "qwen2.5:7b" if "11434" in base else "glm-4.7-flash"

    fallback = os.environ.get("LLM_MODEL_FALLBACK", "").strip()

    content = a.prompt
    if a.file:
        try:
            with open(a.file, encoding="utf-8") as f:
                content = f.read() + "\n\n" + a.prompt
        except OSError as e:
            sys.exit("读不了清单文件：%s" % e)

    messages = []
    if a.system:
        messages.append({"role": "system", "content": a.system})
    messages.append({"role": "user", "content": content})

    body_tpl = {"messages": messages, "temperature": 0.2}
    # 免费档经常「访问量过大」（429 / 1305），自动回落一个模型再试一次
    models = [model] if not fallback or fallback == model else [model, fallback]
    last_err = ""
    for i, m in enumerate(models):
        payload = dict(body_tpl, model=m)
        req = urllib.request.Request(
            base + "/chat/completions",
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": "Bearer " + key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = json.load(resp)
            print(data["choices"][0]["message"]["content"].strip())
            return
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "ignore")[:200]
            last_err = "模型 %s 返回 %s：%s" % (m, e.code, detail)
            if e.code in (429, 503) and i + 1 < len(models):
                continue
            break
        except Exception as e:
            last_err = "调用模型失败：%s" % e
            break
    sys.exit(last_err)


if __name__ == "__main__":
    main()
