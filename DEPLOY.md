# 部署與 demo 備案

鏡頭只能在 **HTTPS** 或 **localhost** 下使用，所以作品要放到有 HTTPS 的網址，或在自己電腦用本機伺服器開。

## 方法一：Netlify Drop（最快，約 1 分鐘）

1. 用電腦版 Chrome 打開 https://app.netlify.com/drop
2. 把整個 `mianxiang` 資料夾拖進頁面的上傳區
3. 上傳完會拿到一個 `.netlify.app` 結尾的網址，用手機或別台電腦打開確認
4. **一定要註冊並認領（claim）這個網站**：沒有認領的網站約一小時後會被刪除
5. 之後要更新：到該網站的 Deploys 頁，把新版資料夾再拖進去即可

注意：
- 不要把 `vendor/`（離線資源）一起上傳。裡面的 wasm 約 10 MB，可能讓上傳卡住；線上版會自動改用 CDN。
- 上傳前先確認資料夾裡沒有 `vendor/manifest.json`，否則線上版會去找不存在的本機檔案。

## 方法二：GitHub Pages（適合長期放、放進作品集）

1. 在 GitHub 建一個新的 public repository，例如 `mianxiang`
2. 把專案檔案上傳到 repository 根目錄（`index.html` 要在最外層）
3. 到 repository 的 **Settings → Pages**
4. 在 **Build and deployment → Source** 選 **Deploy from a branch**
5. Branch 選 `main`，資料夾選 `/(root)`，按 **Save**
6. 等一兩分鐘，網址會是 `https://你的帳號.github.io/mianxiang/`

專案裡已經放了 `.nojekyll`，避免 GitHub 對檔案做額外處理。

## demo 當天的備案（由穩到不穩排序）

| 狀況 | 備案 | 怎麼做 |
| --- | --- | --- |
| 現場網路不穩 | 離線資源 | 事前在有網路的地方執行 `python tools/download_offline.py`，現場用 `python -m http.server 8000` 開 `http://localhost:8000` |
| 鏡頭打不開、光線太差、臨時找不到人入鏡 | 上傳照片 | 開場按「或上傳一張正面照」，事前準備一張光線好的正面照 |
| 電腦整個出問題 | 錄影 | 事前用螢幕錄影錄一次完整流程，放在隨身碟和雲端 |

## 簡報快捷鍵

| 按鍵 | 功能 |
| --- | --- |
| F | 全螢幕 |
| M | 背景音樂開關 |
| N | 音效開關 |
| ← → | 解說頁切換項目 |
| ↑ ↓ | 定髮際時微調金線 |

## demo 前一天的檢查清單

- [ ] 線上網址用另一台電腦和手機都打開過，鏡頭能用
- [ ] 執行過 `download_offline.py`，斷網後用 localhost 測過一次
- [ ] 準備一張光線好的正面照，鏡頭出問題時用「上傳照片」
- [ ] 螢幕錄影備份放在隨身碟
- [ ] 現場喇叭音量測過（音樂預設不大聲，可按 M 關掉）
