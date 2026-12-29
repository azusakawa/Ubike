# 🚴 Ubike 全台漫遊

一個基於 Three.js 的三層模組化網頁遊戲，讓你在真實地形上騎著 YouBike 漫遊台灣。

## 🎮 遊戲特色

- **真實地形**：使用 Mapzen Terrarium DEM 資料（z10 瓦片，153 張），收錄台灣全島 1152×2176 個海拔取樣點
- **NLSC 建築模型**：整合國家地形資訊中心 3D 建築模型資料（22 個主要城市）
- **16 個地標**：台北101、故宮、龍山寺、陽明山、北投溫泉、西門町、野柳、太魯閣、阿里山、日月潭、清境、北港朝天宮、赤崁樓、八五天空之塔、垦丁、綠島
- **環島路線**：預設 16 站環島路線，也可自由漫遊
- **YouBike 系統**：模擬真實 YouBike 騎乘體驗

## 🎯 操作方式

| 按鍵 | 功能 |
|------|------|
| W / ↑ | 催車 |
| S / ↓ | 煞車 |
| A D / ← → | 轉向 |
| 滑鼠 | 自由視角 |
| 滾輪 | 縮放 |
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
├── world.js            # 世界模組（DEM 地形、河川、道路、鐵道、城市、生態）
├── nlsc-buildings.js   # NLSC 建築載入器
├── server.js           # 本地靜態伺服器（port 8765）
├── start.bat           # Windows 啟動腳本
├── buildings/          # 22 個城市幾何檔（city_0.bin ~ city_21.bin）
├── terrain/            # 地形資料
│   ├── heightmap.bin   # 1152×2176 Float32LE 海拔圖
│   ├── nlsc_texture.jpg # NLSC 紋理 atlas
│   └── t8_*.png        # z8 terrarium 瓦片（降採樣來源）
├── terrain10/          # z10 terrarium 原始瓦片（153 張）
├── models/             # 3D 模型
│   └── taiwan.glb      # 16 個地標模型（41 個水密部件）
├── vendor/             # 第三方函式庫
│   ├── three.module.js # Three.js r128
│   ├── loaders/        # GLTFLoader
│   └── utils/          # BufferGeometryUtils
└── tools/              # 資料處理工具
    ├── bake-buildings.js    # NLSC 幾何烘焙器
    ├── verify-baked.js      # 驗證腳本
    └── probe-*.js           # 探測腳本
```

## 🗺️ 座標系統

遊戲使用自訂世界座標系統：

```javascript
const LON0 = 120.0, LAT0 = 25.8, DEG2U = 45;
wx(lon) = (lon - LON0) * DEG2U  // X 軸（以東为正）
wz(lat) = (LAT0 - lat) * DEG2U  // Z 軸（以北为負）
```

- **世界邊界**：lonW=119.53, lonE=122.34, latN=25.82, latS=20.64
- **地形網格**：512×512 頂點，V_SCALE=0.009

## 📊 資料來源

### DEM 地形資料
- **來源**：Mapzen Terrarium（z10 瓦片）
- **格式**：PNG，RGBA 編碼海拔（`h = R*256 + G + B/256 - 32768` 公尺）
- **處理**：153 張 z10 瓦片 → 2× box 降採樣 → `terrain/heightmap.bin`

### NLSC 建築模型
- **來源**：國家地形資訊中心（NLSC）I3S SceneServer
- **格式**：PerAttributeArray topology，包含 position/normal/uv0/color/region
- **處理**：下載 22 個城市層級幾何 → 轉換世界座標 → 烘焙為Compact二進位格式

### 3D 模型
- **來源**：16 個地標的 STL 模型 → sculta 轉換為 GLB
- **格式**：41 個水密部件，總計 ~573K 頂點

## 🛠️ 技術細節

### 建築烘焙格式
```
[header 8 bytes][positions f32×3][uvs f32×2][colors u8×4]
```

- **vcount**：Uint32LE（頂點數量）
- **reserved**：Uint32LE（保留）
- **positions**：Float32LE×3（世界座標）
- **uvs**：Float32LE×2（紋理座標，從 uvRegion 屬性提取）
- **colors**：Uint8×4（RGBA，通常為白色）

### 紋理映射
NLSC 資料的 `uv0` 屬性為常數 (0.5, 0.5)，因此使用 `uvRegion` 屬性（UInt16×4）作為實際紋理座標。

## 📝 授權

- **Three.js**：MIT License
- **DEM 資料**：Mapzen Terrarium（開放資料）
- **建築模型**：國家地形資訊中心（NLSC）
- **地標模型**：公開領域資料

## 🤝 貢獻

歡迎提交 Issue 和 Pull Request！

## 📧 聯絡方式

GitHub: [@azusakawa](https://github.com/azusakawa)

---

**免責聲明**：本遊戲僅供學習和娛樂用途。地形和建築資料僅供參考，不应用于實際導航。