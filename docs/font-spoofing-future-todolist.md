# My Fingerprint 未來 TODO

> 規劃基準：dev-main 完成本階段字體過濾與回歸後  
> Repository：`muink/my-fingerprint`  
> 狀態：後續規劃，非目前版本承諾

## 0. 範圍與原則

目前主要需求已達成，專案暫時完工。以下項目只在重新啟動下一階段時執行，不需要為了清空 TODO 而立即開工。

未來目標，是從目前的「封鎖宿主系統不允許暴露的字體」延伸到「實際渲染也能接近指定目標系統的字體環境」。這包含兩個不同問題：

1. Generic family（例如 `system-ui`）應解析成目標系統對應字體。
2. 網站直接指定具名字體（例如 Segoe UI、Consolas、Liberation、DejaVu、Ubuntu）時，即使宿主沒有該字體，也能使用目標系統的替代字體。

兩者可共用字體資產及載入機制，但實作入口與驗收方式不同。

## 1. P0：Generic family 跨系統映射

### 1.1 Mapping 與 profile

- [ ] 建立由資料檔管理的 generic family mapping，不把各 OS 字體名稱硬編碼在 css.ts／canvas.ts。
- [ ] 第一階段先定義 Windows 11、Ubuntu 24 的映射；macOS profile 可保留，但 Apple 內建字體先不納入字體再發佈範圍。
- [ ] 每個 family 定義 Latin、CJK、Emoji 等字元範圍的候選字體與 fallback chain。
- [ ] 區分 generic family 與具名字體，保留引號語義。
- [ ] 定義字體資產不存在、字形缺失或載入失敗時的 fallback 行為。

### 1.2 實作優先級

| 優先級 | Generic family | 規劃 |
|---|---|---|
| P0 | `system-ui` | 優先映射至目標系統代表性的 UI 字體 |
| P0 | `ui-sans-serif` | 與目標系統 UI sans family 對應，並與 system-ui 保持一致策略 |
| P1 | `serif`、`sans-serif`、`monospace` | 評估是否需要明確映射，避免破壞瀏覽器／使用者原生 fallback |
| P2 | `ui-serif`、`ui-monospace` | 初期保留占位，不急於實作 |
| P2 | `cursive`、`fantasy`、`math`、`emoji`、`fangsong`、`ui-rounded` | 依字體資產、字形支援與實際價值逐項決定 |

### 1.3 字元範圍映射

- [ ] **Latin**：優先選擇排版度量接近目標系統原生 UI／正文字體的候選字體。
- [ ] **CJK**：分別考慮繁體中文、簡體中文、日文及韓文的字形覆蓋與 fallback；不能只沿用 Latin 字體。
- [ ] **Emoji**：選擇具彩色 Emoji 支援的字體，確認瀏覽器對彩色字體格式的支援及實際彩繪效果。
- [ ] 定義混合字串中 Latin／CJK／Emoji 不同字元範圍的 fallback 次序。
- [ ] 保留字重、斜體、可變字體軸與字距等必要資訊，避免映射後產生不必要的合成粗體、合成斜體或行高偏移。

### 1.4 CSS 與 Canvas 一致性

- [ ] 建立共用 mapping resolver，避免 CSS 與 Canvas 各自維護不同映射規則。
- [ ] 覆蓋 inline style、CSSOM、stylesheet、Shadow DOM、SVG、DOM 字體度量與 Web Animations。
- [ ] 覆蓋 Canvas 2D、OffscreenCanvas 與 Worker 的字體設定。
- [ ] 區分頁面可讀到的原始 family 值與實際交給渲染器使用的目標 family，避免 getter、CSSOM 或計算樣式直接暴露內部替換名稱。
- [ ] 確保 Web Font 優先順序不被 generic mapping 破壞。
- [ ] 確保頁面明確使用的具名 Web Font 不會被誤判為 generic family。

### 1.5 驗收條件

- [ ] 同一目標 profile 在 CSS 與 Canvas 中使用相同 mapping 決策。
- [ ] 在沒有目標原生字體的宿主系統上，實際渲染確實使用指定替代字體，而不是回落至宿主系統字體。
- [ ] Latin、CJK、Emoji 分別具有可量測的 fallback／字形覆蓋驗證。
- [ ] 原始 CSS／Canvas family 值及 Web Font 行為不產生不必要回歸。
- [ ] 不要求重跑完整宿主系統 × 目標系統矩陣；先挑能明確驗證 mapping 生效的代表性組合。

## 2. P0：擴展提供目標系統字體（WOFF2）

這是先前提出的另一個主要構想：使用者不必在宿主 OS 手動安裝目標系統字體，由擴展本身提供可合法再發佈的替代字體資產。目標不只是讓 system-ui 看起來相近，也要能處理網站直接指定或測量具名字體的情況。

### 2.1 字體候選與授權

- [ ] 盤點 Windows 11、Ubuntu 24 profile 中常被網站探測或直接指定的字體。
- [ ] 優先處理常見 UI、正文與等寬字體，例如 Segoe UI、Consolas、Liberation、DejaVu、Ubuntu 等具名字體情境。
- [ ] 選擇排版度量、字形設計及字重分布接近目標字體的替代品。
- [ ] 逐一確認字體授權、再散布、格式轉換及子集化條款；不能假設宿主 OS 內建字體可以隨擴展重新散布。
- [ ] macOS 內建字體暫不納入第一批資產；現有 macOS 15 preset 不等於已取得 Apple 字體再散布權。
- [ ] 為每個字體記錄來源、版本、授權、原始檔 hash、轉換工具與產物 hash。

### 2.2 字體資產與子集

- [ ] 評估使用 WOFF2 作為主要字體資產格式。
- [ ] 按目標 OS、family、weight、style／variation axis 建立資產目錄與 metadata。
- [ ] 以 Latin、CJK、Emoji Unicode 範圍進行子集化，減少單一字體檔案體積。
- [ ] CJK 子集需評估常用字覆蓋、罕用字 fallback 與繁簡日韓字形差異，避免過度子集化造成缺字。
- [ ] Emoji 資產需確認色彩字體格式、瀏覽器支援、字形著色及 fallback。
- [ ] 為不同字重與斜體提供明確對應，避免瀏覽器大量合成粗體／斜體。
- [ ] 保留字體授權文件與產物建置流程，讓後續更新可重現。

### 2.3 瀏覽器載入與具名 family alias

- [ ] 設計擴展內部字體 family namespace，避免與頁面自訂 Web Font 或其他擴展名稱碰撞。
- [ ] 將資產透過擴展可存取資源載入，確認 Chromium 與 Firefox 的 extension URL、CSP、web_accessible_resources 行為。
- [ ] 設計延遲載入與快取，只載入目前目標 profile 及實際需要的字體子集。
- [ ] 建立對應的 @font-face／FontFace 註冊機制，讓 CSS、Canvas、OffscreenCanvas 共用字體資產。
- [ ] 明確處理 `local("目標字體名稱")`：瀏覽器的 local() 只會查找宿主系統本地字體，不會自動搜尋擴展內 WOFF2。若要用擴展資產替代，必須在攔截層把符合規則的 local source 導向擴展資源或內部 face；只把 WOFF2 放進套件並不足夠。
- [ ] 處理網站直接指定具名 family 的情況，讓 `font-family: "Segoe UI"` 等請求可以使用目標 profile 的替代資產。
- [ ] 保留頁面原始 family 值的可觀察語義，同時讓實際渲染使用替代資產。
- [ ] 覆蓋 Window、Worker、FontFace、FontFaceSet 與 OffscreenCanvas 載入路徑。
- [ ] 避免內部 family、擴展 URL、載入順序或 placeholder 透過 Font Loading API／Resource Timing 等介面產生額外辨識訊號。

### 2.4 效能與相容性

- [ ] 採用按需載入，避免安裝後一次載入所有 OS／所有 Unicode 子集。
- [ ] 評估套件總大小、單字體大小、快取命中與首次渲染延遲。
- [ ] 驗證 font-display、載入失敗、離線、擴展更新及 profile 切換時的 fallback 行為。
- [ ] 評估 Shadow DOM、constructed stylesheet、跨 frame 與 Worker 中的資源可用性。
- [ ] 確保擴展內建字體不破壞頁面原有 URL Web Font、圖示字體與 ligature。

### 2.5 驗收條件

- [ ] 在沒有安裝目標系統字體的宿主環境中，具名目標字體與 generic mapping 都能實際渲染擴展提供的替代字體。
- [ ] 不依賴外部網路即可載入擴展內建字體。
- [ ] CSS、Canvas、OffscreenCanvas、Worker 的實際渲染結果一致。
- [ ] Latin、CJK、Emoji 字形覆蓋與 fallback 均有測試證據。
- [ ] 封鎖的宿主 local font 不會因新增內建字體功能而重新暴露。
- [ ] 資產授權、來源及建置方式可追蹤、可重現。

## 3. P1：字體資產與 Generic Mapping 整合

Generic family mapping 與 WOFF2 資產應共用 profile／metadata，不應各自維護重複對照表。

- [ ] 建立統一 profile schema：目標 OS、generic family、具名 alias、字元範圍、字體資產、weight/style 與 fallback。
- [ ] 將 `fonts.json` 的系統字體 allowlist 與新增的 font asset manifest 分離：前者負責本地字體是否可用，後者負責可提供哪些替代資產。
- [ ] 明確區分三種狀態：宿主本地字體允許、擴展內建字體可用、頁面 Web Font 可用。
- [ ] 決定目標字體尚未載入時的 fallback 與快取策略。
- [ ] 讓 generic family 與具名字體 alias 共用同一套資產選擇邏輯。

## 4. P1：針對性驗證與測量工具

- [ ] 保留現有 `myfp-font-environment-setup.js`，以實際宿主字體建立 ALW／BLK fixture。
- [ ] 為新 WOFF2 資產加入 metadata 驗證：family、weight、style、unicode coverage、授權與 hash。
- [ ] 比較目標原生系統與替代字體的 Canvas TextMetrics、DOM 尺寸、SVG 幾何與 raster 輸出。
- [ ] 對 Latin、CJK、Emoji 分開比較；像素 hash 只作輔助，不單獨作為唯一判定依據。
- [ ] 驗證網站直接測量 Segoe UI、Consolas、Liberation、DejaVu、Ubuntu 等具名字體的行為，而不只測 generic token。
- [ ] 驗證 FontFaceSet、Resource Timing 與 local source 過濾，確保新增資產不打開新的字體探測側通道。
- [ ] 只在實作改動觸及的路徑增加回歸測試；已通過且沒有變更的測試不重複擴張。

## 5. P2：視實際需求再評估

- [ ] macOS 15 具名系統字體的替代方案；先解決授權與度量相似度，不假設可打包 Apple 原生字體。
- [ ] `ui-serif`、`ui-monospace` 的完整映射。
- [ ] `cursive`、`fantasy`、`math`、`ui-rounded`、`fangsong` 等較少見 generic family 的目標行為。
- [ ] 更完整的跨系統診斷矩陣；目前六組資料足以作為當前階段記錄，不需要為了追求矩陣完整而重跑。
- [ ] 有實際需求時，再評估更多瀏覽器或特殊 Worker／Shadow DOM 相容性。

## 6. 建議實作順序

| 階段 | 工作 | 交付物 |
|---|---|---|
| 1 | Generic mapping 規格與 profile schema | Mapping 表、family／字元範圍與 fallback 規則 |
| 2 | 選定可合法再散布的替代字體 | 字體候選清單、授權紀錄、度量比較 |
| 3 | WOFF2 子集與 asset manifest | 可重現資產產線及版本化資產 |
| 4 | 擴展載入與 local／具名 family 導流 | CSS、Canvas、Worker 共用字體資源層 |
| 5 | Generic family 對應與 fallback | 優先完成 system-ui、ui-sans-serif |
| 6 | 針對性回歸與效能驗證 | 目標宿主環境的功能、度量與資源載入報告 |

## 7. 重新啟動專案時的第一個決策

先不要立即寫 generic mapping 或開始打包字體。第一步應先決定：

1. 第一批完整支援哪些目標 profile（建議先 Windows 11 與 Ubuntu 24）。
2. `system-ui`、`ui-sans-serif` 的 Latin／CJK／Emoji 候選字體與 fallback。
3. 哪些具名字體需要擴展提供替代資產，以及每個候選字體能否合法再散布。

這三項決策會影響 WOFF2 子集、資產大小、CSS alias、local source 導流與測試矩陣。先完成規格，再開始實作，可避免先打包字體後才發現 mapping 或授權策略不合適。

---

## 目前狀態

- [x] 本階段主要字體過濾與 Web Font 相容性需求完成。
- [x] CSS／CSS parser／FontFace／FontFaceSet 回歸與 build 已由使用者確認通過。
- [ ] Generic family 跨系統映射：尚未實作。
- [ ] 擴展內建目標系統替代字體：尚未實作。

後兩項是下一階段功能，不影響目前版本的階段完工判定。
