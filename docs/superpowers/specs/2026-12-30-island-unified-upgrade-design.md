# 全台 3D 場景輪廓與防穿模統一升級（設計）

日期：2026-12-30　狀態：使用者已核准方案 A（「方案A開工」）

## 意圖
讓全台（不限大安起點）的 3D 場景與物理一致：官方 NLSC 建築全台直接渲染；官方未覆蓋處由執行期抓取的 OSM 街廓補位；都市地面改水泥鋪面、道路有立體人行道與標線；全島建築牆面可碰撞、地面可貼合。

## 方案
- **A（採用）**：動態 Overpass 街廓串流 + 起點 3×3 預烘種子。900 m 世界對齊方格；玩家 1.3 km 內排隊抓取、超過 2.9 km 卸載；IndexedDB 快取；一次一個請求，端點 maps.mail.ru → overpass-api.de → kumi，失敗退避重試；HUD 顯示載入中。無網路時仍可玩（NLSC + 主要公路 + 已快取街廓）。
- B：預烘全島圖磚（檔案數百 MB、不適合 Pages）→ 不採用。

## 設計
### 資料與模組
- `mapdata/urban.json`：`tools/bake-urban.js` 由 OSM `place` 節點烘焙 `[lon,lat,r]`（city 4500 m、town 1800、suburb 1100、quarter 800、neighbourhood 650、village 450）。
- `mapdata/sectors/s_<ix>_<iz>.json`：`tools/bake-sectors.js` 烘焙起點 3×3 街廓；格式 `{buildings:[h,lon,lat...], roads:[code,width,lon,lat...], areas:[kind,lon,lat...], trees:[lon,lat...], pois}`。
- 道路類別 `ROAD_CLASSES = [primary, secondary, tertiary, residential, unclassified, service, living_street, pedestrian, footway, cycleway, path, steps, track]`（代碼 0–12）；地區類別 `AREA_KINDS = [park, garden, grass, playground, pitch, water, urban, forest, farmland]`。
- 街廓歸屬：建築以形心落在街廓內者屬該格；道路與地區多邊形以街廓矩形裁切（平鋪無重疊）；樹與街道家具節點以座標落在格內者。
- `world.js`：`buildTerrain` 以 urban 遮罩把城鎮（海拔 <500 m）改水泥灰、移除噪聲都市色塊；`buildRoads` 只畫 motorway/trunk 並註冊「橋面/路面高度」到 64 m 網格，匯出 `roadDeckAt(x,z)`。
- `local.js`：物理核心。32 m 網格（surf/obs/crowns，可依 owner 卸載）+ NLSC（牆段 32 m 網格 + 屋頂三角面）。匯出 `groundAt(x,z,yRef)`、`resolveMove`、`cameraBlocked`、`registerNlscBuildings(pos)`、`nlscRoofAt(x,z)` 與街廓註冊函式。
- `district.js`：由街廓資料產生幾何並註冊物理：
  - 建築重疊過濾：OSM 建築形心或 ≥50% 取樣點落在 NLSC 屋頂內即略過。
  - 補位建築：1.2 m 女兒牆（0.22 m 厚）、1–3 個屋頂突出物；臨寬路（路寬 ≥12 m、距路 ≤3 m）的邊一樓退縮 2.5 m、0.36 m 方柱、3.6 m 樓板；碰撞輪廓用退縮後多邊形 + 柱圓。
  - 鋪面：urban 灰色、forest/grass/park 綠、water 水面（碰撞）；lift 0.12；路面 0.35；人行道 0.50（路寬 ≥7 m 的 primary–unclassified 兩側 2.5 m，路緣立面 0.52 m 厚）；步道 0.24。
  - 標線：中央黃虛線（primary–tertiary 且寬 ≥7）、寬 ≥13 車道白虛線、寬 ≥9 白色邊線、路口斑馬線與停止線（共點路口）。
  - 清除重疊：樹不得在建築/NLSC 內或車道內；路燈、長椅、垃圾桶、飲水台、YouBike、噴水池不得在建築/NLSC 內或車道內；公園隨機樹避開建物、道路（含人行道）與水。
- `sectors.js`：街廓管理、Overpass 抓取、裁剪、IndexedDB 快取、預載/卸載、HUD 狀態。
- `nlsc-buildings.js`：移除 1.12 km 裁切，全量註冊牆段與屋頂。
- `index.html`：啟動順序 NLSC → 街廓；每幀 `updateSectors`；`groundAt` 傳入目前車高作 yRef。
- `map.js` 不變。

## 取捨與限制
- 捷運/高架橋下等「多層」僅用 yRef 判斷前後高度（±1.2 m 步階），未做完整多層物理。
- 都市底色以 place 圓盤近似，鄉間邊界粗略；街廓內才用精確 landuse。
- 主要公路（motorway/trunk）仍為全域粗略帶狀，不在其上畫人行道/標線；primary 改由街廓繪製。
- 動態街廓首次載入依賴公開 Overpass，可能 5–15 秒或暫時失敗。

## 驗證
`node --check`；`shot.mjs`：大安、台中市區（動態抓取）截圖；NLSC 全量載入與重疊過濾；NLSC 牆與補位建築碰撞滑動；`groundAt` 路面/人行道/綠地/橋面；樹/燈清除；FPS；console 無錯誤；Pages 驗證。
