# 🚴 Ubike 全台漫遊

一個基於 Three.js 的三層模組化網頁遊戲，讓你在真實地形上騎著 YouBike 漫遊台灣。

## 🎮 遊戲特色

- **真實地形**：使用 Mapzen Terrarium DEM 資料（z10 瓦片，153 張），收錄台灣全島 1152×2176 個海拔取樣點
- **真實河川與湖泊**：OpenStreetMap 河川中心線與湖泊／水庫多邊形，轉為貼合地形的 3D 帶狀水面與湖面（1,674 條河川、89 座湖泊水庫）
- **真實公路與鐵路**：OSM 國道、省道主線與鐵路主線，轉為貼合地形的 3D 路基、路面與鋼軌（22,672 條道路、4,322 條鐵路）
- **NLSC 建築模型**：整合國家地形資訊中心 3D 建築模型資料（22 個主要城市）
- **16 個景點座標**：台北101、故宮、龍山寺、陽明山、北投溫泉、西門町、野柳、太魯閣、阿里山、日月潭、清境、北港朝天宮、赤崁樓、八五天空之塔、垦丁、綠島，以真實經緯度作為 HUD 位置提示與小地圖環島路線站點；3D 外觀全部由真實地形、OSM 與 NLSC 建築呈現
- **真實比例**：1 世界單位 = 1 公尺，水平以 WGS84 每度公尺數投影、垂直 1:1 不誇張；時速表與里程以當地緯度的 WGS84 公尺換算
- **安全起點**：大安森林公園（海拔 8.6–14.8 m、坡度約 ≤2.3%、非湖面、離河 2.1 km、最近建築 272 m），按 R 可重新出發
- **第三人稱相機**：具地形與建物避讓，視線被山脊、建築、樹幹／樹冠或 NLSC 建築擋住時自動沿視線拉近
- **地圖**：扁平化向量地圖（俯視、OSM 風格配色），右上小地圖固定在街道層級（1 px = 2 m、以北為上、玩家置中，顯示街道／巷弄／步道、公園綠地、水池、河川與建築輪廓）；按 `M` 或點小地圖開啟置中放大地圖，從街道層級一路縮放到全島（1 px = 0.5 m ～整島），可拖曳平移、滾輪縮放、點擊設定導航目的地（景點附近自動吸附），HUD 顯示方向箭頭與真實距離，抵達 20 m 內自動完成並響鈴
- **自由漫遊**：全島自由騎乘，可隨時用大地圖點擊導航
- **起點周邊真實近景**：大安森林公園半徑 1.2 km 的 OSM 細節（5,087 棟建築輪廓+高度、2,365 條次要道路／巷弄／步道、188 個公園綠地水池、1,360 棵樹），NLSC 建築於此半徑內由 OSM 取代避免重疊；路面有中央虛線，建築立面以程序化窗格著色
- **街道家具**：同半徑內的真實 OSM 節點，以簡單幾何放置 77 張長椅、63 盞路燈、18 個垃圾桶、66 座飲水台、87 座 YouBike 租借站與 1 座噴水池（皆朝向最近的道路／步道）
- **貼地與車身姿態**：車高採用實際地表頂面（路面 +0.35 m、步道 +0.24 m、綠地 +0.12 m），不再陷入路面；依前後與左右取樣高度差做出俯仰與側傾（限制在合理角度）
- **物理碰撞**：以 32 m 空間網格索引，0.35 m 圓形騎乘者對建築輪廓、樹幹、水池、街道家具做推出並沿牆滑行（不卡牆）；海面不可進入；1.12 km 外的 NLSC 建築以屋頂三角面阻擋並軸向滑動；正面被擋時車速衰減
- **YouBike 系統**：依真實尺寸建模（全長約 1.75 m、軸距 1.12 m、24 吋輪徑、把手高 1.05 m），含輻條、擋泥板、鏈輪/鏈條/曲柄/踏板與騎乘者，踏板與雙腿隨車速踩踏；最高時速 23.4 km/h

## 🎯 操作方式

| 按鍵 | 功能 |
|------|------|
| W / ↑ | 催車 |
| S / ↓ | 煞車 |
| A D / ← → | 轉向 |
| 滑鼠 | 自由視角 |
| 滾輪 | 縮放（大地圖開啟時為地圖縮放） |
| M / 點小地圖 | 開啟／關閉放大地圖（拖曳平移、點擊導航、Esc 關閉） |
| T | 切換視角（第一人稱/第三人稱） |
| N | 響鈴 |
| R | 重新出發 |

## 🚀 快速開始

### 本地運行

```bash
# 克隆仓库
git clone https://github.com/azusakawa/Ubike.git
cd Ubike

# 啟動本地伺服器
node server.js
# 或双击 start.bat
```

瀏覽器開啟 `http://localhost:8765`

### GitHub Pages

遊戲已部署至 GitHub Pages：
**https://azusakawa.github.io/Ubike/**

## 📁 專案結構

```
ubike-taiwan/
├── index.html          # 遊戲主頁面（三人稱視角、UI、控制）
├── world.js            # 世界模組（DEM 地形、OSM 河川/湖泊/公路/鐵路）
├── nlsc-buildings.js   # NLSC 建築載入器
├── local.js            # 起點周邊 OSM 近景（建築、巷弄、公園、樹木、街道家具）＋貼地高度、碰撞、相機遮擋查詢
├── facade.js           # 建築立面程序化窗格材質
├── map.js              # 扁平化向量地圖（小地圖街道層級、M 鍵放大地圖拖曳/縮放/點擊導航）
├── server.js           # 本地靜態伺服器（port 8765）
├── start.bat           # Windows 啟動腳本
├── buildings/          # 22 個城市幾何檔（city_0.bin ~ city_21.bin）
├── mapdata/
│   ├── osm.json        # OSM 向量資料（河川、湖泊、公路、鐵路；由 tools/bake-osm.js 產生）
│   ├── local.json      # 起點 1.2 km OSM 近景（由 tools/bake-local.js 產生）
│   └── streets.json    # 起點 3.2 km 街道層級地圖向量（建築、道路、地類、河川；由 tools/bake-streets.js 產生）
├── terrain/            # 地形資料
│   ├── heightmap.bin   # 1152×2176 Float32LE 海拔圖
│   └── t8_*.png        # z8 terrarium 瓦片（降採樣來源）
├── terrain10/          # z10 terrarium 原始瓦片（153 張）
├── vendor/             # 第三方函式庫
│   ├── three.module.js # Three.js r160
│   ├── loaders/        # GLTFLoader
│   └── utils/          # BufferGeometryUtils
└── tools/              # 資料處理工具
    ├── bake-buildings.js        # NLSC 幾何烘焙器
    ├── bake-building-colors.js  # NLSC 建築顏色烘焙器（逐節點 atlas 取樣）
    ├── bake-osm.js              # OSM Overpass 下載、簡化與烘焙器
    ├── bake-local.js            # 起點周邊 OSM 近景烘焙器（--cache 可重複使用下載結果）
    ├── bake-streets.js          # 起點周邊街道層級地圖向量烘焙器（--cache 可重複使用下載結果）
    ├── verify-mapdata.js        # mapdata/osm.json 驗證腳本
    ├── verify-baked.js          # NLSC 幾何驗證腳本
    └── probe-*.js               # NLSC 服務探測腳本
```

## 🗺️ 座標系統

遊戲使用真實公尺的世界座標系統（1 單位 = 1 公尺）：

```javascript
const LON0 = 120.0, LAT0 = 25.8;
const KX = 102141.035, KY = 110751.056; // WGS84 每度公尺數 @ 23.5°N（台灣中心緯度）
wx(lon) = (lon - LON0) * KX  // X 軸（以東為正）
wz(lat) = (LAT0 - lat) * KY  // Z 軸（以南為正）
V_SCALE = 1                  // 垂直 1:1，不做地形誇張
```

- **世界邊界**：lonW=119.53, lonE=122.34, latN=25.82, latS=20.64（X −48.0 km ~ 239.0 km、Z −2.2 km ~ 571.5 km）
- **投影誤差**：經度方向在南北兩端（21.9°N / 25.3°N）約 ±1.5%，其餘誤差 <1%；時速與里程顯示會用當地緯度的 `metersPerDeg()` 換算成真實距離
- **地形網格**：768×1536 網格（約 374×374 m/格，接近 DEM 解析度）
- **深度範圍**：相機 near 0.1 m / far 900 km，啟用 `logarithmicDepthBuffer` 避免 z-fighting
- **自行車**：輪徑 0.63 m、軸距 1.12 m、全長約 1.75 m；最高 6.5 m/s（23.4 km/h）

## 📊 資料來源

### DEM 地形資料
- **來源**：Mapzen Terrarium（z10 瓦片）
- **格式**：PNG，RGBA 編碼海拔（`h = R*256 + G + B/256 - 32768` 公尺）
- **處理**：153 張 z10 瓦片 → 2× box 降採樣 → `terrain/heightmap.bin`

### NLSC 建築模型
- **來源**：國家地形資訊中心（NLSC）I3S SceneServer
- **格式**：PerAttributeArray topology，包含 position/normal/uv0/color/region
- **處理**：下載 22 個城市層級幾何 → 轉換世界座標 → 烘焙為Compact二進位格式
- **顏色**：`bake-building-colors.js` 逐節點下載 I3S atlas 與幾何，取 `uvRegion` 中心 texel 顏色 × 幾何頂點色後寫入 `city_*.bin` 的 colors 欄位；部分城市（L2、L3 等 13 層）NLSC 只提供 32×32 白色佔位 atlas，實際顏色即為幾何頂點色。遊戲執行時不再載入 atlas 紋理

### OSM 河川、湖泊、公路與鐵路
- **來源**：OpenStreetMap（Overpass API），© OpenStreetMap contributors
- **擷取範圍**：`20.64,119.53,25.82,122.34`（與地形網格相同，範圍外的點會裁切）
- **圖層**：`waterway=river`；`natural=water` 與 `waterway=reservoir`（湖泊、水庫）；`highway=motorway|trunk|primary`（不含 `*_link` 匝道）；`railway=rail|light_rail`（排除場站側線 `service` 與非主線 `usage`）
- **處理**：Douglas–Peucker 簡化（約 100–150 m 容許誤差）→ 經緯度取 4 位小數 → `mapdata/osm.json`（約 1.9 MB）
- **湖泊水位**：以 DEM 在湖緣與湖心取樣之下三分之一高度估算；執行時在 768×1536 地形網格上對湖緣外 1.25 格內的頂點下挖，避免粗略網格蓋住湖面
- **3D 呈現**：河川為貼合地形的帶狀水面（主要河川依河口級真實寬度 0.5–2.2 km、未命名小河 15 m）；湖泊為水平水面多邊形；公路為帶狀路面（國道 36 m、省道 24 m、主要道路 16 m，高於河面形成跨河橋面）；鐵路為 10 m 道床加標準軌距 1.435 m 雙鋼軌；皆以 `heightAt()` 貼合地形網格
- **重跑**：`node tools/bake-osm.js`（連線 Overpass）或 `node tools/bake-osm.js --cache <資料夾>`（讀取已下載的 `osm_*.json`）
- **驗證**：`node tools/verify-mapdata.js`

### 場景外觀
- 早期版的 16 組自製地標模型（誇張比例的假山、假湖、宮牆等）已移除，不再下載 `taiwan.glb`
- 3D 外觀來源：DEM 地形、OSM 河川/湖泊/公路/鐵路、NLSC 真實建築、起點周邊 OSM 近景；景點座標只用於 HUD 與地圖標記
- **起點近景**（`local.js`）：`mapdata/local.json` 以 (121.5355, 25.0315) 為心半徑 1200 m 抓取 OSM；建築依 `height`/`building:levels` 給高、道路依 `width`/`lanes` 或級別預設寬度、公園綠地與水池貼合地形（三角細分至約 28 m）、樹木為 OSM `natural=tree` 節點加上公園內依邊界散布（避開步道、水池與起點 18 m）、街道家具為 OSM `amenity=bench|waste_basket|drinking_water|bicycle_rental|fountain` 與 `highway=street_lamp` 節點；半徑 1120 m 內的 NLSC 三角面於載入時剔除
- **貼地、碰撞與相機**（`local.js`）：`buildLocal()` 同時建立三張 32 m 網格——地表（道路線段／綠地輪廓 → `groundAt(x,z)` 回傳地形加路面抬升）、障礙（建築與水池多邊形、樹幹與街道家具圓 → `resolveMove(ox,oz,nx,nz,r)` 最多 3 次迭代推出，海面與 NLSC 屋頂三角面另外阻擋）、樹冠（橢球 → 相機遮擋）；`cameraBlocked(x,z,y)` 供第三人稱相機沿視線取樣，被擋即拉近。NLSC 建築在 `nlsc-buildings.js` 載入時以 `registerNlscRoofs()` 註冊法線朝上、水平投影大於 2 m² 的屋頂三角面（牆面投影成線段不阻擋道路）
- **立面窗格**（`facade.js`）：以 `onBeforeCompile` 在 MeshLambertMaterial 上依世界座標與法線畫出 2.7 m × 3.2 m 窗格與屋頂色差，不用額外貼圖
- **地圖**（`map.js`）：扁平化向量風格（俯視、無暈渲陰影、OSM Carto 風配色）。全島以 `heightAt()` 產生 200 m/px 海陸底圖（陸地依海拔分淡色），疊 OSM 湖泊、主要河川（線寬依真實河寬）、鐵路與國道／省道／主要道路；起點周邊 3.2 km 另用 `mapdata/streets.json` 畫街道／巷弄／步道（依等級與實際路寬分色、單行道外殼、虛線小徑）、公園綠地／住宅商業區／水池、河川與建築輪廓。小地圖 210×270、固定 1 px = 2 m（可視 420×540 m），以玩家為中心、方向箭頭隨車頭轉；放大圖 1–6 倍（1 px = 0.5 m ～整島），開啟時為 1 px = 4 m，顯示比例尺、指北針、游標經緯度與海拔；標籤重疊時自動換位
- 小地圖不再畫景點連線（舊版黃色環島折線已移除），只顯示景點橘點、玩家紅色方向箭頭與黃色目的地標記（目的地超出小地圖範圍時沿邊緣顯示方向點）

## 🛠️ 技術細節

### 建築烘焙格式
```
[header 8 bytes][positions f32×3][uvs f32×2][colors u8×4]
```

- **vcount**：Uint32LE（頂點數量）
- **reserved**：Uint32LE（保留）
- **positions**：Float32LE×3（世界座標；現有 `city_*.bin` 仍為舊制 `DEG2U=45`、`V_SCALE=0.0045`，`nlsc-buildings.js` 載入時換算為公尺；以更新後的 `tools/bake-buildings.js` 重烘即直接輸出公尺）
- **uvs**：Float32LE×2（uvRegion 左上角標準化座標，僅供參考，執行時不使用）
- **colors**：Uint8×4（RGB + alpha 255，由 `tools/bake-building-colors.js` 產生）

### 建築顏色烘焙
NLSC 幾何的 `uv0` 為常數 (0.5, 0.5)，每個頂點的 `uvRegion` 是 atlas 上的 1 texel 區塊（32/65535 寬）。`tools/bake-building-colors.js` 依 `city_*.bin` 的頂點順序重新下載各城市幾何與對應節點 atlas，以 `uvRegion` 中心 texel 取樣（atlas 列由上往下，v=0 為頂列），乘上幾何 color 屬性後存入 `colors`。執行時 `nlsc-buildings.js` 只使用頂點色，不載入任何 atlas 圖片，因此沒有舊版共用單張 atlas 造成的黑色條紋。

## 📝 授權

- **Three.js**：MIT License
- **DEM 資料**：Mapzen Terrarium（開放資料）
- **OpenStreetMap 資料**：© OpenStreetMap contributors，ODbL 1.0
- **建築模型**：國家地形資訊中心（NLSC）

## 🤝 貢獻

歡迎提交 Issue 和 Pull Request！

## 📧 聯絡方式

GitHub: [@azusakawa](https://github.com/azusakawa)

---

**免責聲明**：本遊戲僅供學習和娛樂用途。地形和建築資料僅供參考，不应用于實際導航。