# My Fingerprint 字體偽裝功能實作總結

> 文件狀態：階段完工紀錄  
> Repository：`muink/my-fingerprint`（fork；上游為 `omegaee/my-fingerprint`）  
> 分支：`dev-main`  
> 紀錄基準：`09d574fccb653a9dcf8540c5fb6ea84f32e45ed6`  
> 日期：2026-12-19

## 1. 摘要

本階段的主要目標，是降低網站透過 JavaScript、CSS、Canvas 與 Font Loading API 靜默探測宿主系統字體的能力，同時盡量保留網頁自帶 Web Font 的正常使用，避免字體過濾破壞圖示字體、ligature、遠端字體與頁面排版。

本階段已完成的主要能力：

- 依照字體 allowlist 過濾不允許使用的本地系統字體。
- 覆蓋 Canvas 2D、OffscreenCanvas、CSS／CSSOM、DOM、SVG、FontFace、FontFaceSet 與 Worker 相關入口。
- 將 URL-backed Web Font 與本地系統字體區分，保留合法 Web Font。
- 避免 local-only @font-face 成為系統字體 allowlist 的繞過方式。
- 隱藏擴展為封鎖字體建立的內部 placeholder，降低 Font Loading API 洩漏封鎖字體狀態的機會。
- 建立跨平台測試字體 fixture 與多組瀏覽器回歸腳本。

**本階段不代表已完成完整的跨作業系統字體偽裝。** Generic family 的實際解析仍由宿主系統／瀏覽器決定；擴展也尚未內建目標作業系統的真實替代字體。跨系統 generic family 映射與擴展提供 WOFF2 字體列為未來工作。

## 2. 字體策略與設定

字體清單集中於 [`public/settings/fonts.json`](../public/settings/fonts.json)，而不是散落在實作程式中。

| 設定 | 字體名稱數量 |
|---|---:|
| Default | 26 |
| Windows 11 | 221 |
| macOS 15 | 633 |
| Ubuntu 24 | 118 |

這些清單代表策略設定中的字體名稱，不代表目前宿主系統一定已安裝這些字體，也不會自行安裝或提供字體檔案。

啟用字體策略時，`src/core/tasks.ts` 會讀取 `action.fonts.supported` 與 `action.fonts.allowlist`：

- **allowSet**：允許保留的字體名稱，以小寫形式比較。
- **blocklist**：supported 中不在 allowlist 的字體。
- 字體策略為 Default，或必要清單為空時，不安裝這組字體 hooks。
- 隨機模式會依 seed 從 supported 中加入部分字體至 allowSet。

allowlist 負責控制本地字體名稱是否可用，不負責提供宿主系統缺少的字體。

## 3. 已完成的功能

### 3.1 Canvas 2D 與 OffscreenCanvas

實作：[`src/core/fonts/canvas.ts`](../src/core/fonts/canvas.ts)

已覆蓋：

- `CanvasRenderingContext2D.font`
- `OffscreenCanvasRenderingContext2D.font`
- 支援環境中的 Worker OffscreenCanvas 字體設定
- Canvas font shorthand 與 family list 解析
- 多個 family、引號名稱及 generic family 的區分
- 將封鎖字體替換為可用 fallback
- 保留頁面讀取 `ctx.font` 時看到的原始指定字串

Setter 在字體進入繪製引擎前過濾封鎖字體；Getter 透過內部狀態保留頁面原先指定的字串，降低單純讀取 `ctx.font` 就察覺字體被改寫的機會。

### 3.2 CSS、CSSOM 與 DOM 字體過濾

實作：[`src/core/fonts/css.ts`](../src/core/fonts/css.ts)

主要覆蓋範圍：

- Inline style：`style.fontFamily`、`style.font`、`setProperty()`、`cssText`、`setAttribute('style', ...)`。
- CSSOM：`CSSStyleRule.style`、`CSSStyleSheet.insertRule()`、`replaceSync()`、`replace()`、`CSSGroupingRule.insertRule()`。
- Style 元素及文字節點更新：`textContent`、`nodeValue`、CharacterData 操作。
- DOM 插入與解析：`appendChild()`、`insertBefore()`、`replaceChild()`、`append()`、`prepend()`、`replaceChildren()`、`innerHTML`、`outerHTML`、`insertAdjacentHTML()`、Range、DOMParser 等。
- Stylesheet：動態插入的 style／link、`@import`、constructed stylesheet、`adoptedStyleSheets`。
- Shadow DOM：可觀察的 open／closed ShadowRoot、動態建立的 ShadowRoot、innerHTML 及部分 declarative Shadow DOM 路徑。
- SVG：font-family attribute、setAttribute*、Attr.value、NamedNodeMap 變更及 SVG 字體度量 API 的實際呈現。
- 舊式 HTML `<font face>` attribute。
- CSS custom properties／`var()`：避免變數或 fallback 中藏入封鎖字體名稱後繞過過濾。
- Web Animations API：`Element.animate()`、`KeyframeEffect` constructor／`setKeyframes()` 中的 font-family 與 font。

**Quoted generic family** 已特別區分：未加引號的 `monospace` 是 generic family；`"monospace"` 是一般具名 family。對於 CSSOM 解析後可能正規化並移除引號的插入路徑，會在交給原生 CSSOM 解析前先處理原始宣告。

### 3.3 CSS parser 與 local() 過濾

實作：[`src/core/fonts/css-parser.ts`](../src/core/fonts/css-parser.ts)

共用 parser 提供：

- `stripCssComments()`：移除 CSS 註解，不誤刪字串內容中的註解樣式文字。
- `splitCssList()`：只在頂層逗號切分，保留字串及函式參數內的逗號。
- `filterLocalFontSources()`：保留 allowlist 中的 `local()`，移除封鎖的 local source，並保留 URL 等非 local source。

涵蓋前置空白、`LOCAL()` 大小寫、`LOCAL/**/()` 註解插入，以及 URL 與 local source 混合列表。當來源列表只剩封鎖的 local source 時，會替換成 `local("")`。

### 3.4 FontFace constructor

實作：[`src/core/fonts/font-face.ts`](../src/core/fonts/font-face.ts)

已攔截 Window／Worker 中可用的 FontFace constructor：

- 對字串型 source 執行共用 `filterLocalFontSources()`。
- 封鎖未列入 allowlist 的 `local()`。
- 保留 Data URL／URL 等非 local source。
- 不將 `FontFace.load()` 的 loaded／error 結果直接當成本地字體是否安裝的判定。

### 3.5 FontFaceSet placeholder 隱藏

實作：[`src/core/fonts/font-face-set.ts`](../src/core/fonts/font-face-set.ts)

為封鎖字體建立內部 placeholder face 並註冊到原生 FontFaceSet，降低頁面由 Font Loading API 得知封鎖字體狀態的機會。

頁面可見的集合介面會隱藏這些 placeholder，包含：

- `has()`、`delete()`、`add()`、`clear()` 的相應行為
- `load()` 回傳結果
- `forEach()`
- `size`
- `Symbol.iterator`、`entries()`、`keys()`、`values()`

迭代器以原生 iterator 為基礎，只過濾擴展自己的 placeholder，保留瀏覽器原生迭代器語義。add() 回傳實際呼叫的 receiver；clear() 後會恢復擴展需要的 placeholder，同時保留原生 CSS-connected face 行為。

注意：`FontFaceSet.check()` 檢查的是字體載入狀態，不是直接查詢作業系統是否安裝某個字體，不能視為可靠的 OS 字體安裝探測器。

### 3.6 Web Font 例外管理

Web Font registry 位於 `css.ts`：

- 只有真正包含 `url()` 的 `@font-face` 才會將 family 登記為 Web Font。
- `@font-face` 的 src 中，封鎖的 local source 會被移除，URL source 會保留。
- local-only `@font-face` 不會取得 Web Font 例外，避免建立 local alias 繞過系統字體 allowlist。
- 若 Web Font 晚於 CSS family 使用宣告出現，registry 更新後會重新評估先前的 CSS／SVG／HTML 字體宣告。
- Stylesheet 或 `@font-face` 規則移除後會重建 registry，撤銷不再有效的 Web Font 例外。

這也處理了 Web Font 圖示字體與 ligature icon 因過早被替換成 fallback 而失效的相容性問題。

### 3.7 Worker 相關支援

Worker 回歸腳本涵蓋 Worker 中可用的 FontFace、FontFaceSet 與 OffscreenCanvas 字體操作。實際支援仍取決於瀏覽器是否在該 Worker global 提供對應 API。

## 4. Generic family 現況與診斷

目前 CSS 與 Canvas 會識別並保留以下 13 個 generic family token：

`serif`、`sans-serif`、`monospace`、`cursive`、`fantasy`、`system-ui`、`ui-serif`、`ui-sans-serif`、`ui-monospace`、`ui-rounded`、`math`、`emoji`、`fangsong`。

**目前完成的是 generic family 的辨識與保留，不是跨系統映射。** 例如模擬 Ubuntu 時，`system-ui` 的實際字體仍可能由 Windows 宿主系統決定；讀取 `getComputedStyle().fontFamily` 看到 generic token，也不能證明最後使用的實際字體。

### 4.1 本階段診斷結果

診斷以 13 個 generic family、Latin／CJK／Emoji 三類字元，共 39 個量測項目作為比較基礎。已完成六組宿主系統／瀏覽器／模擬目標組合：

| 宿主系統／瀏覽器 | 模擬目標 | 未變化 | 變化 |
|---|---|---:|---:|
| Windows / Firefox | Ubuntu 24 | 36/39 | 3（fangsong） |
| Windows / Chromium | Ubuntu 24 | 36/39 | 3（fangsong） |
| Linux / Firefox | Windows 11 | 39/39 | 0 |
| Linux / Chromium | Windows 11 | 39/39 | 0 |
| macOS / Firefox | Windows 11 | 39/39 | 0 |
| macOS / Chromium | Windows 11 | 39/39 | 0 |

六組環境的 system-ui Latin Canvas 寬度，在診斷的啟用前後比較中沒有變化。Windows → Ubuntu 的變化集中於 fangsong，Firefox 與 Chromium 結果一致。

這些數據只代表已測組合，不是完整宿主系統 × 目標系統交叉矩陣。使用者已決定不再為補齊矩陣投入時間，因此這項診斷按本階段目標結案，不再擴大測試。

## 5. 回歸測試與建置結果

測試腳本位於目前 repository 的 `tests/fonst/` 路徑（目錄拼法依目前分支保留）。

| 測試／腳本 | 覆蓋範圍 | 最終回報 |
|---|---|---:|
| `myfp-css-regression.js` | CSS、CSSOM、DOM、SVG、Shadow DOM、動畫與 Web Font 動態情境 | PASS（使用者回報） |
| `css-parser.test.mjs` | CSS list parser、註解及 local source filter | 11/11 PASS |
| `myfp-fontface-regression.js` | Data URL／混合 URL source 相容性 | 2/2 PASS |
| `myfp-fontfaceset-regression.js` | FontFaceSet 集合、placeholder、iterator 與 clear 行為 | FS1–FS7：7/7 PASS |
| `myfp-webfont-regression.js` | Web Font 延遲註冊、URL source、local-only alias | 使用者曾回報相關回歸通過 |
| `myfp-worker-font-regression.js` | Worker 的 FontFace／FontFaceSet／OffscreenCanvas | 已建立並使用回歸腳本 |
| Canvas regression scripts | Canvas／OffscreenCanvas 字體、TextMetrics 與 raster | 使用者曾回報相關測試通過 |
| `myfp-unicode-range-regression.js` | BMP、補充平面、CJK／Emoji range 與 local source | 已建立專項回歸腳本 |
| `npm run build` | TypeScript 編譯與 Vite build | 成功（使用者確認） |

測試環境準備腳本 `myfp-font-environment-setup.js` 會在關閉字體保護時實際探測宿主字體，找出與 baseline 度量不同的 ALW／BLK 字體，並將 fixture 存在同源 localStorage。測試不單靠 UA、platform 或 Client Hints 判定宿主 OS，也不假設 preset 中列出的字體必定已安裝。

以上結果以使用者提供的實際瀏覽器回報為準；本報告未在使用者的瀏覽器環境中自行重跑全部測試。CSS browser regression 的 PASS 回報是在後續追蹤生命週期整理前取得；最後一次 build 則是在 FS1–FS7 通過後確認成功。

## 6. 已知限制與本階段未包含項目

1. **未安裝目標系統字體：** allowlist 不會在宿主系統安裝或提供目標字體。
2. **未實作 generic family 跨系統映射：** `system-ui`、`ui-sans-serif` 等仍由宿主瀏覽器／系統解析。
3. **未隨擴展提供目標系統 WOFF2 字體：** FontFaceSet 內部 placeholder 使用的空 WOFF2 不等於目標系統字體包。
4. **診斷矩陣不完整：** generic 診斷只涵蓋上述六組組合，不補齊完整矩陣。
5. **macOS 原生字體再發佈未納入：** macOS 15 preset 存在，但不代表計畫再發佈 Apple 內建字體。

## 7. 主要程式與測試入口

- [字體策略接線：`src/core/tasks.ts`](../src/core/tasks.ts)
- [Canvas／OffscreenCanvas：`src/core/fonts/canvas.ts`](../src/core/fonts/canvas.ts)
- [CSS／DOM／CSSOM：`src/core/fonts/css.ts`](../src/core/fonts/css.ts)
- [CSS parser：`src/core/fonts/css-parser.ts`](../src/core/fonts/css-parser.ts)
- [FontFace：`src/core/fonts/font-face.ts`](../src/core/fonts/font-face.ts)
- [FontFaceSet：`src/core/fonts/font-face-set.ts`](../src/core/fonts/font-face-set.ts)
- [字體設定：`public/settings/fonts.json`](../public/settings/fonts.json)
- [回歸測試目錄：`tests/fonst/`](../tests/fonst)

## 8. 完工結論

以本階段已定義的需求而言，字體探測面過濾、Web Font 相容性、FontFace／FontFaceSet 隱藏及相關回歸工作已達成主要目標。dev-main 本階段可視為完工並暫停功能開發。

Generic family 跨系統映射與擴展內建目標系統字體屬於下一階段，不是本次完工的未交付缺陷。
