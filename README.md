# 🚴 Ubike 全台漫遊

一個基於 Three.js 的三層模組化網頁遊戲，讓你在真實地形上騎著 YouBike 漫遊台灣。

## 🎮 遊戲特色

- **真實地形**：使用 Mapzen Terrarium DEM 資料（z10 瓦片，153 張），收錄台灣全島 1152×2176 個海拔取樣點
- **真實河川與湖泊**：OpenStreetMap 河川中心線與湖泊／水庫多邊形，轉為貼合地形的 3D 帶狀水面與湖面（1,674 條河川、89 座湖泊水庫）
- **真實公路與鐵路**：OSM 國道、省道主線與鐵路主線，轉為貼合地形的 3D 路基、路面與鋼軌（22,672 條道路、4,322 條鐵路）
- **NLSC 建築模型**：整合國家地形資訊中心 3D 建築模型資料（22 個縣市全數載入、不再裁切），屋頂與牆面都登記為全島碰撞／相機遮擋；部分只有屋頂的模型以屋頂輪廓作為足跡碰撞
- **16 個景點座標**：台北101、故宮、龍山寺、陽明山、北投溫泉、西門町、野柳、太魯閣、阿里山、日月潭、清境、北港朝天宮、赤崁樓、八五天空之塔、垦丁、綠島，以真實經緯度作為 HUD 位置提示與小地圖環島路線站點；3D 外觀全部由真實地形、OSM 與 NLSC 建築呈現
- **真實比例**：1 世界單位 = 1 公尺，水平以 WGS84 每度公尺數投影、垂直 1:1 不誇張；時速表與里程以當地緯度的 WGS84 公尺換算
- **安全起點**：大安森林公園（海拔 8.6–14.8 m、坡度約 ≤2.3%、非湖面、離河 2.1 km、最近建築 272 m），按 R 可重新出發
- **第三人稱相機**：具地形與建物避讓，視線被山脊、建築、樹幹／樹冠或 NLSC 建築擋住時自動拉近（遇阻快速拉近、解除後緩慢拉遠），位置以 dt 指數平滑，避免鏡頭抖動
- **地圖**：扁平化向量地圖（俯視、OSM 風格配色），右上小地圖固定在街道層級（1 px = 2 m、以北為上、玩家置中，顯示街道／巷弄／步道、公園綠地、水池、河川與建築輪廓）；按 `M` 或點小地圖開啟置中放大地圖，從街道層級一路縮放到全島（1 px = 0.5 m ～整島），可拖曳平移、滾輪縮放、點擊設定導航目的地（景點附近自動吸附），HUD 顯示方向箭頭與真實距離，抵達 20 m 內自動完成並響鈴
- **自由漫遊**：全島自由騎乘，可隨時用大地圖點擊導航
- **全島真實街廓**：以 900 m 世界對齊街廓為單位，起點周邊 3×3 街廓預先烘焙（`mapdata/sectors/`），其餘地區騎乘時由 Overpass 動態抓取並快取於 IndexedDB（一次一個請求、端點依序備援、失敗退避重試）；玩家 1.3 km 內自動載入、2.9 km 外卸載，新區域首批約需 5–15 秒（畫面下方顯示「載入周邊街道…」），離線時仍可用 NLSC 建築、主要公路與已快取街廓
- **全島真實地覆**：地形顏色改用全島 OSM 真實地覆分類（森林、灌叢、草地、農地、公園、運動場、都市、公墓、軍事、裸岩、沙灘、濕地、水域；`mapdata/landcover.bin`），取代原先以海拔＋噪聲推測的地覆；高海拔漸淡回山帶色、陡坡混向裸岩，海面與湖面仍為動態水材質；已載入街廓內的森林另散布 3D 樹木且不加水泥緣石
- **街廓內容**（`district.js`）：OSM 建築（與 NLSC 屋頂重疊 ≥50% 者自動跳過）含女兒牆、1–2 個屋頂突出物（樓梯間／機房）、不鏽鋼水塔（鋼架＋圓桶＋桶蓋）與冷氣室外機，臨 12 m 以上寬路者底層退縮 2.5 m 形成騎樓、方柱與一樓樓板下的分段彩色招牌帶；車行道路（寬 ≥7 m）附 2.5 m 人行道、15 cm 路緣、中央黃虛線／車道白虛線／邊線／斑馬線／停止線，遇其他車行道路時人行道自動切開、只是被平行巷弄／側車道擋住時改為縮窄到路緣為止（不留地形縫），路口轉角另鋪柏油補面填滿相鄰兩臂路緣與人行道外緣間的缺口；路口依台灣標準設懸臂式車輛號誌：橫向三色燈箱（面向來車由左至右紅／黃／綠）、每燈獨立遮光罩、吊掛於懸臂下（淨高 ≥4.5 m）、燈桿立於行進方向右側人行道，燈桿上另有上紅下綠行人號誌、懸臂上掛綠底白框路名牌，依路口端點自動判斷方向，沿車行道路每 ~34 m 交錯兩側設置路燈；公園、綠地、農地、森林、住宅商業區（水泥灰）與水池貼合地形，園區內散布樹木；街道家具為 OSM 真實節點（長椅、路燈、垃圾桶、飲水台、YouBike 站、噴泉），與建築、NLSC 或車道重疊者自動剔除
- **貼地與車身姿態**：車高採實際地表頂面（街廓路面 +0.35–0.45 m、人行道再 +0.15 m、步道 +0.24 m、綠地／鋪面 +0.10–0.14 m、主要公路與跨河橋面），依前後左右高度差做出俯仰與側傾（限制在合理角度）；一次只容許上階 1.2 m，避免在高架橋下被吸上橋面。車高、俯仰、側傾再以 dt 指數低通（高度 τ≈0.12 s、姿態 τ≈0.14 s，瞬移 >2 m 直接貼合），跨越路面／人行道／綠地接縫時不再瞬間彈跳
- **程序化 PBR 地表**（`surfaces.js`）：不載入貼圖檔，全部在 `onBeforeCompile` 以世界座標產生（座標先摺回小範圍避免大數雜訊失真）：柏油路面有骨料顆粒、輪胎壓痕帶、直邊修補塊、裂縫與鑄鐵人孔蓋（金屬度、粗糙度、凹凸法線逐像素變化）、人行道為交錯紅／灰磚＋導盲磚帶、公園步道為紅土／碎石質感（皆有法線擾動與距離淡化）；水面為動態漣漪法線＋菲涅爾天空反射（`tickWater(t)` 更新）、地形加入田野／林相／都市中近尺度雜訊、樹冠為多層葉簇斑駁、草地為乾濕斑塊＋草葉亮點
- **物理碰撞**：以 32 m 空間網格索引，0.35 m 圓形騎乘者對全島 NLSC 牆面與屋頂輪廓、街廓建築（含騎樓柱）、樹幹、水池、街道家具做推出並沿牆滑行（不卡牆）；海面不可進入；正面被擋時車速衰減；街廓卸載時同步移除其物理資料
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
├── nlsc-buildings.js   # NLSC 建築載入器（全台 22 層，註冊全島牆面與屋頂輪廓碰撞）
├── local.js            # 全島物理核心：地表高度、碰撞滑行、NLSC 牆面／屋頂、相機遮擋查詢
├── district.js         # 單一街廓建置器：道路/人行道/標線、建築/騎樓、綠地/水池、樹木、街道家具
├── sectors.js          # 900 m 街廓管理：種子/IndexedDB 快取、Overpass 動態抓取、載入與卸載
├── facade.js           # 建築立面程序化窗格材質、草地程序化材質
├── surfaces.js         # 世界空間程序化 PBR 材質：柏油路、人行道、步道、水面、地形、樹冠
├── map.js              # 扁平化向量地圖（小地圖街道層級、M 鍵放大地圖拖曳/縮放/點擊導航）
├── server.js           # 本地靜態伺服器（port 8765）
├── start.bat           # Windows 啟動腳本
├── buildings/          # 22 個城市幾何檔（city_0.bin ~ city_21.bin）
├── mapdata/
│   ├── osm.json        # OSM 向量資料（河川、湖泊、公路、鐵路；由 tools/bake-osm.js 產生）
│   ├── urban.json      # 全台 OSM place 節點轉成的市區圓盤（決定地形是否呈水泥灰；由 tools/bake-urban.js 產生）
│   ├── landcover.bin   # 全島 OSM 地覆分類柵格（768×1536 RLE；由 tools/bake-landcover.js 產生）
│   ├── sectors/        # 起點周邊 3×3 預烘街廓（index.json + s_<ix>_<iz>.json；由 tools/bake-sectors.js 產生）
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
    ├── bake-sectors.js          # 街廓 OSM 烘焙器（--cache 可重複使用下載結果；執行期 sectors.js 使用同一套解析規則）
    ├── bake-urban.js            # 全台市區範圍烘焙器（OSM place 節點 → mapdata/urban.json）
    ├── bake-landcover.js        # 全島 OSM 地覆分類烘焙器（Overpass 分磚 → mapdata/landcover.bin）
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
- **地形網格**：768×1536 網格（約 374×374 m/格，接近 DEM 解析度）；地形頂點色優先採用全島 OSM 真實地覆（`mapdata/landcover.bin`，森林／灌叢／草地／農地／公園／運動場／都市／公墓／軍事／裸岩／沙灘／濕地／水域 13 類），缺資料處才退回海拔／坡度噪聲與 place 圓盤都市色；高海拔地覆漸淡回依海拔的山帶色，陡坡混向裸岩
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

### OSM 地覆（全島 3D 地形著色）
- **來源**：OpenStreetMap（Overpass API 分 1° 圖磚抓取，`tools/bake-landcover.js`），© OpenStreetMap contributors
- **圖層**：`natural=wood|scrub|grassland|heath|wetland|bare_rock|scree|sand|beach|shingle|mud|fell`、`landuse=forest|farmland|grass|meadow|orchard|vineyard|allotments|farmyard|greenhouse_horticulture|aquaculture|cemetery|military|quarry|recreation_ground|village_green|residential|commercial|industrial|retail|construction|education|religious|reservoir|basin`、`leisure=park|garden|golf_course|pitch|playground|track`、`natural=water`（不含 `leisure=nature_reserve` 保護區，避免把整片山林塗成公園綠）
- **處理**：多邊形（含 relation 外環／內環）以 even-odd 掃描線依面積由大到小點陣化到 768×1536 地形網格（與地形頂點同範圍、同 row-major 由南到北），輸出 `mapdata/landcover.bin`（RLE 壓縮；檔頭含 13 類圖例名稱，執行時依名稱對色）
- **重跑**：`node tools/bake-landcover.js --cache <資料夾> [--preview <file.bmp>]`（快取每個圖磚的原始 Overpass 回應 gzip；`--preview` 輸出分類預覽圖）
- **3D 呈現**：`world.js` `buildTerrain` 逐頂點取地覆類別上色（森林深綠、農地稻田／旱田混色、都市水泥灰、裸岩、沙灘、水域藍等），取代原先以海拔＋噪聲推測的地覆色塊；`district.js` 另在已載入街廓的森林（`natural=wood`／`landuse=forest`）內以 24 m 間距散布較大樹冠的 3D 樹木，森林／農地改為自然地表不再加水泥緣石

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
- 3D 外觀來源：DEM 地形、OSM 河川/湖泊/公路/鐵路、NLSC 真實建築、全島動態 OSM 街廓；景點座標只用於 HUD 與地圖標記
- **動態街廓**（`sectors.js` + `district.js`）：街廓邊長 900 m、對齊世界網格（`ix=floor(x/900)`、`iz=floor(z/900)`）；`sectors.js` 先讀 `mapdata/sectors/index.json` 預載種子街廓，其餘排隊向 Overpass（maps.mail.ru → overpass-api.de → kumi.systems，20 秒逾時）抓取，成功後存入 IndexedDB `ubike-sectors`；每幀 `updateSectors(px,pz)` 維護 1.3 km 內需求、卸載 2.9 km 外街廓（呼叫 `unregisterOwner` 移除物理資料、釋放該街廓幾何）。解析規則（Douglas–Peucker 簡化、多邊形/線段裁切、建築高度、路寬、地類對應、路口切段）與 `tools/bake-sectors.js` 相同
- **三環距離管理與子格架構**（`sectors.js`）：900 m 街廓邏輯拆為 225 m 子格（4×4），每子格依玩家距離分環：Ring 0（0–250 m）高細節 3D 模式、Ring 1（250 m–1.1 km）標準街廓與 NLSC 量體、1.1–1.8 km 保留、>1.8 km 完整卸載並 `.dispose()` 幾何與物理資料（`UNLOAD_R` 由 2.9 km 改為 1.8 km）；子格進入 Ring 0 時升級街廓為 `detail` 模式重建
- **NLSC 與 OSM 高度融合及近景反轉互斥**（`nlsc-buildings.js`、`district.js`、`local.js`）：`local.js` 拆出 `nlscRoofHeight(x, z)`（不受抑制的原始屋頂高度）與抑制感知的 `nlscRoofAt`；Ring 0 內 OSM 建築不再因「與 NLSC 重疊 ≥50%」跳過，改以 `nlscRoofHeight` 取真實高度上限；`suppressNlsc(owner, footprints)` 將 OSM 足跡登記到 32 m 抑制索引，`resolveMove`/`cameraBlocked` 於抑制區內跳過 NLSC 牆面/屋頂，改用 OSM 建築含騎樓的碰撞；`nlsc-buildings.js` 每城獨立 material + 1024×1024 遮罩貼圖（`setNlscSubHidden`），子格被 OSM 足跡覆蓋時 shader `discard` 隱藏 NLSC，無足跡覆蓋的建築維持顯示 NLSC
- **全島公路與街廓互斥**（`world.js` + `sectors.js`）：全域 motorway/trunk 粗略帶狀面與湖面按 900 m 街廓切成獨立 mesh；街廓載入時 `setSectorGlobalVisible(key, true)` 隱藏該範圍的全域面、卸載時顯示，同一範圍只畫一套（不疊加塗層、不調高 Y 偏移或 renderOrder 蓋住舊幾體）。街廓道路分級含 motorway/trunk（共 15 級），與 `tools/bake-sectors.js` 同步。公路材質另有遮罩（`roadMaterial`）：街廓載入時以 `uMaskRect`/`uDeckRanges` 遮罩 `discard` 簡化公路，跨河橋面沿程區間保留
- **近景實體建築（Ring 0）**（`district.js`）：玩家 250 m 內的街廓以 `detail` 模式建置，建築立面加實體 3D 模組（內凹窗框 + 玻璃、陽台板、冷氣架），以世界座標確定性雜湊決定位置（不用 `Math.random()`），全部以 `InstancedMesh` 統一實例化；與 NLSC 重疊 ≥50% 者仍跳過 OSM 建築（不共牆閃爍），碰撞由 `addObstaclePoly`（退縮後輪廓）與騎樓方柱決定。路口標線高度依交會處最高路面統一計算（取相交各路 lift 最大值），避免路面斜切斑馬線
- **街廓幾何與物理**（`district.js`）：`buildDistrict(scene, owner, data)` 回傳 `{group, stats}`，所有物理物件以 owner 標記。道路疊放順序 motorway→service 每級差 0.02 m、同級再依雜湊加 0–9 mm 偏差避免 Z-fighting；標線分層：黃線 +0.022 m、白線 +0.036 m、斑馬線/停止線 +0.052 m 並開啟 polygonOffset；綠地/鋪面 +0.10–0.12 m（靠抬升分層，不靠 polygonOffset 疊加），公園／花園／草地等整齊綠地外緣加 15 cm 水泥緣石帶（森林、農地不加）；森林內散布 3D 樹木；綠地材質法線固定朝上（避免三角切面法線不一造成塊狀明暗）；人行道以 0.25 m 級距沿法線往外取樣求可鋪寬度，碰到其他車行道路車道邊緣即停（路口處整段切開、平行側車道旁縮窄），並以 3 m 間距取樣讓切口貼齊路口；路口轉角在相鄰兩臂路緣交點外側鋪柏油補面（外緣多延伸 1 m 補站距造成的缺角）並登記物理面，避免人行道切口與斜交路口露出地形；號誌燈面（紅／黃／綠圓燈）與遮光罩、路名牌、行人號誌以實例化幾何產生；OSM 建築輪廓內縮 5 cm 避免連棟共牆閃爍；騎樓含淺灰天花板（朝下）與明亮的一樓牆面/櫥窗。中央雙黃線與車道虛線在路口前依相交道路半寬（含人行道）+斑馬線/停止線區淨空，端點共點與 T 形中段接入都會偵測，黃線不進入路口。OSM 與 NLSC 重疊判定：建築中心 + 各頂點落在 NLSC 屋頂三角面內的比例 ≥50% 即略過
- **貼地、碰撞與相機**（`local.js`）：`groundAt(x,z,yRef)` 取地形、街廓路面/人行道/步道/綠地/鋪面與主要公路橋面（`world.roadDeckAt`）的最大值，但只接受不超過 `yRef+1.2 m` 的抬升面（`index.html` 傳入上一幀車高）；`resolveMove(ox,oz,nx,nz,r)` 做海面阻擋、NLSC 牆面/屋頂足跡、街廓建築與水池多邊形、樹幹/家具圓形推出（最多 3 輪，沿牆滑行）；`cameraBlocked(x,z,y)` 檢查建築、樹幹、樹冠、NLSC 屋頂與牆線。NLSC 於 `nlsc-buildings.js` 載入時以 `registerNlscBuildings()` 註冊：屋頂三角面（水平投影 ≥2 m²）供重疊過濾與相機，屋頂三邊與非屋頂三角面的較長邊（量化 0.25 m 去重）作為全島碰撞線段
- **立面窗格**（`facade.js`）：以 `onBeforeCompile` 在 MeshStandardMaterial 上依世界座標、法線與每棟 `aMeta`（地面高、樣式）程序化畫出：深色窗框 + 上深下淺藍灰玻璃漸層 + 窗台高光 + 部分窗戶窗簾／百葉、二丁掛/暗紅磚/水泥雜訊外牆、雨痕髒污、米白/淺灰/淡卡其/暗紅磚/玻璃帷幕五種色系、一樓明亮店面櫥窗、屋頂日曬斑駁；玻璃區粗糙度 0.16、牆面 0.92（PBR 光澤分區）；綠地材質（`greenMaterial`）加乾濕／修剪斑塊、草叢團塊、草葉亮點與枯黃斑塊；不用額外貼圖
- **地表與水面材質**（`surfaces.js`）：`roadMaterial`／`walkMaterial`（人行道獨立網格，`aLat` 屬性標示距路緣距離以畫導盲磚）／`pathMaterial`／`waterMaterial`（海、河、湖、街廓水池共用，`uTime` 動態漣漪）／`terrainMaterial`（DEM 地形）／`foliageMaterial`（實例化樹冠，支援 `USE_INSTANCING`）。皆為 MeshStandardMaterial PBR 掛鉤：覆寫 `roughnessmap_fragment`、`metalnessmap_fragment`、`normal_fragment_maps` 與 `color_fragment`；世界座標先 `mod` 摺回小範圍，再使用小乘數 `fHash` 避免 10 萬公尺級座標造成 float 精度流失。統一貼圖管理器 `usePBRSet`：程序化 PBR 集合（asphalt/brick/gravel/grass/tile/concrete，含法線由高度圖 Sobel 計算、粗糙度與 AO 通道）作為 fallback，若 `textures/<name>/<name>_albedo|normal|rough|ao.png` 存在則自動換上 AmbientCG/Poly Haven 無縫圖片；柏油基礎色調回中深灰（#4a4e54~#5e6268），shader 保留雙尺度（近距微紋理 + 遠距宏觀斑塊）與掠角天光反射；樹木改用多層交錯葉簇貼圖（AlphaTest leaf cards）+ `InstancedMesh`，貼圖烘入由底至頂受光漸層
- **全域光照與陰影**（`index.html`）：`PMREMGenerator` 由程序化晴空漸層（天頂藍→地平線暖白）生成 `scene.environment`；`renderer.toneMapping = ACESFilmicToneMapping`、曝光 1.0；`shadowMap.enabled = true`（`PCFSoftShadowMap`），太陽陰影攝影機覆蓋玩家周圍 90 m×90 m、2048×2048，每幀跟隨玩家並對齊世界空間 texel 步距（≈0.044 m）防閃爍；單車、騎士、號誌桿、建築與樹木投射陰影，路面/綠地/地形接收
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