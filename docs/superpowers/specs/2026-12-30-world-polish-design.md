# 真實場景打磨：貼地、碰撞、相機防穿模、街道家具（設計）

日期：2026-12-30
狀態：已獲使用者核准（「開工」）

## 意圖
讓起點大安森林公園周邊（1.2 km 真實 OSM 資料圈）的騎乘體驗更貼近真實：車子貼在路面上、不穿過建築／樹幹／水池／海、相機不穿牆穿樹，並用真實 OSM 資料補上街道家具。

## 目標
- 車高使用實際地表頂面（路面 +0.35 m、步道 +0.24 m、綠地 +0.12 m），不再陷在路面下；車身隨坡度俯仰、側傾（限制角度）。
- 碰撞：OSM 建築輪廓、樹幹、水池以圓（半徑 0.35 m）做推出並沿牆滑行；海面（地形 < 0.05 m）不可進入；NLSC 建築（1.12 km 外）以屋頂三角面在 XZ 平面阻擋並軸向滑動。
- 第三人稱相機：在地形之外，另避開建築（屋頂高度以下）、樹幹、樹冠、NLSC 建築，被擋時拉近。
- 環境：`tools/bake-local.js` 增加 OSM 真實 `amenity=bench|waste_basket|drinking_water|bicycle_rental|fountain`、`highway=street_lamp` 節點，於 3D 場景以簡單幾何（長椅、垃圾桶、飲水台、YouBike 站、噴水池、路燈）放在真實座標；街道家具也列入碰撞（小圓）。

## 非目標
- 不做行人、車流、動態陰影、全島非都市區街道家具。
- 不做人行道／路緣石（交叉口會出現橫跨巷口的凸起條，先略過）。
- 不改地圖（2D）與導航邏輯。

## 制約
- 只用既有資料與標準函式庫；不新增執行期依賴。
- 碰撞查詢需 O(1) 級（32 m 空間網格），不影響每幀效能。
- 既有 `heightAt`／道路幾何不動；物理為加在 `local.js` 的模組狀態，`index.html` 只改移動、車身姿態與相機。

## 做法
- `local.js` 模組內新增物理狀態 `P`：`surf`（地表 seg/綠地 ring 網格）、`obs`（多邊形＋圓形障礙網格）、`crownCells`（樹冠）、`nlsc`（屋頂三角面網格）。
  - 新匯出：`groundAt(x,z)`、`resolveMove(ox,oz,nx,nz,r)`、`cameraBlocked(x,z,y)`、`registerNlscRoofs(positions)`。
  - 多邊形推出：找最近邊界點；圓心在多邊形內 → 推到邊界外 r；在外且距邊界 < r → 推離至 r。最多 3 次迭代。
  - NLSC 屋頂：只收法線朝上（|ny|/|n| ≥ 0.6）且水平投影 > 2 m² 的三角面，避免牆面。
- `nlsc-buildings.js`：`loadBuildings` 對每座城市（轉換世界座標、裁切後）呼叫 `registerNlscRoofs(positions)`。
- `index.html`：移動改為 `resolveMove`；`py = groundAt`；`bike.rotation.order = 'YXZ'` 並以前後左右取樣做 pitch/roll；相機路徑檢查加 `cameraBlocked`；正面卡住時速度減半。
- `tools/bake-local.js`：新增 `pois` 查詢，輸出 `pois`：`bench/lamp/bin/water/fountain` 為 `[lon,lat,...]` flat 陣列，`rent` 為 `[lon,lat,name,...]`，另附 `rentCap`（容量，平行陣列，可缺）。

## 取捨
- 相機避樹冠用橢球近似（樹冠半徑略有 ±12% 擾動，保守取最大半徑）。
- NLSC 碰撞用軸分離滑動（比逐邊推出來得簡單；在棋盤狀市區可接受），標註 `shortcut:`。
- 樹幹碰撞圓取底部半徑 + 0.05 m。

## 驗證
- `node --check` 所有改到的 js。
- `shot.mjs` 實測：停在路面時 `bike.position.y` 與 `groundAt` 一致（透過動態 import `local.js` 比對）；朝建築／樹／水池前進被擋且可沿牆滑動；相機靠牆不穿入；截圖確認長椅／路燈／YouBike 站出現在公園；console 無錯誤。
