#!/usr/bin/env python3
"""
下載離線 demo 需要的資源到 vendor/，之後即使現場沒有網路也能跑。

用法（在專案資料夾執行，需要網路，只要跑一次）：
    python tools/download_offline.py

會下載：
  - MediaPipe 臉部偵測程式與 wasm（vendor/mediapipe/）
  - 臉部偵測模型 face_landmarker.task（vendor/mediapipe/）
  - 轉場大字的筆順資料（vendor/hanzi/）
完成後會建立 vendor/manifest.json，網頁偵測到它就會改用本機檔案。

注意：離線時仍需用本機伺服器開啟（例如 python -m http.server 8000），
Google 字型離線時會改用電腦內建字型。
"""
import json
import os
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR = os.path.join(ROOT, "vendor")
MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14"
MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
HANZI = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/{}.json"
CHARS = "對定解流向筊變"

FILES = [
    (f"{MP}/vision_bundle.mjs", "mediapipe/vision_bundle.mjs", True),
    (f"{MP}/wasm/vision_wasm_internal.js", "mediapipe/wasm/vision_wasm_internal.js", True),
    (f"{MP}/wasm/vision_wasm_internal.wasm", "mediapipe/wasm/vision_wasm_internal.wasm", True),
    (f"{MP}/wasm/vision_wasm_nosimd_internal.js", "mediapipe/wasm/vision_wasm_nosimd_internal.js", False),
    (f"{MP}/wasm/vision_wasm_nosimd_internal.wasm", "mediapipe/wasm/vision_wasm_nosimd_internal.wasm", False),
    (MODEL, "mediapipe/face_landmarker.task", True),
] + [(HANZI.format(urllib.parse.quote(c)), f"hanzi/{c}.json", False) for c in CHARS]


def fetch(url, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers={"User-Agent": "mianxiang-offline/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as f:
        total = 0
        while True:
            chunk = r.read(1 << 16)
            if not chunk:
                break
            f.write(chunk)
            total += len(chunk)
    return total


def main():
    failed_required = []
    for url, rel, required in FILES:
        dest = os.path.join(VENDOR, rel)
        try:
            size = fetch(url, dest)
            print(f"  ✓ {rel}  ({size / 1024:.0f} KB)")
        except Exception as e:  # noqa: BLE001
            mark = "✗" if required else "–"
            print(f"  {mark} {rel}  下載失敗：{e}")
            if required:
                failed_required.append(rel)
    if failed_required:
        print("\n必要檔案下載失敗，未建立 manifest.json，網頁會繼續使用網路版本。")
        sys.exit(1)
    with open(os.path.join(VENDOR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"version": 1, "mediapipe": "0.10.14"}, f)
    print("\n完成。用 python -m http.server 8000 開啟，就會自動改用 vendor/ 裡的離線資源。")
    print("想改回網路版本：刪掉 vendor/manifest.json 即可。")


if __name__ == "__main__":
    main()
