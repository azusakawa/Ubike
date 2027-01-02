# Sculta 資產規格書（Ring 0 離線資產庫）

## 1. 目錄結構

```
assets/
  preview.html              # 獨立輕量預覽頁（GLTFLoader + PBR 光照，不影響主遊戲流程）
  sculta/
    src/*.sculta            # Sculta-Pipe 原始碼（離線開發，CLI 批次生成）
    glb/*.glb               # 匯出資產（Y-up，1 unit = 1 m）
    preview/*.png           # Sculta 多視角預覽圖（--view quad）
    manifest.json           # 資產索引（id / name / kind / origin / facing / file / source / preview / triangles / materials / bbox / gap_filled / ring0_uses）
```

硬護欄：`sculta-3d` 不寫進 `package.json`、鎖檔或任何前端程式碼；專案內只保留原始腳本、`.glb`、預覽圖與 `manifest.json`。

## 2. CLI 流程（已實測）

```bash
npx -y sculta-3d spec                       # 語法規格
npx -y sculta-3d eval --strict --json --out assets/sculta/glb/<id>.glb \
  --render assets/sculta/preview/<id>.png --size 512 assets/sculta/src/<id>.sculta
npx -y sculta-3d inspect --yup --json assets/sculta/glb/<id>.glb
```

- `eval --strict` 通過 watertight / manifold 檢查後才匯出。
- `inspect --yup` 回報 Y-up 包圍盒、三角形數、材質槽位數。
- 不需改 MCP 設定（`sculta mcp --root` 僅在互動式編輯時使用）。

## 3. 原點與朝向規範

| 類型 | `kind` | 原點規則 | 面向 |
|---|---|---|---|
| 落地物件 | `floor` | 底面中心 `minY = 0`（Y-up），長軸沿 X | `facing: "+Z"`（正面朝 +Z） |
| 掛牆物件 | `wall` | 貼牆背面中心 `Z = 0`（背面平面） | `facing: "+Z"`（正面朝 +Z，牆在 -Z 側） |

- Sculta 內部為 Z-up 建模，匯出時以 `--yup` 轉換為 Y-up（`asset.extras.sculta_yup: true`）。
- 所有 `.glb` 單一 `result` 零件，材質槽位 `<= 3`，供 `GLTFLoader` 拆出幾何與材質後統一 `InstancedMesh` 批次渲染。
- 材質預留與 `surfaces.js` 一致的世界座標粗糙度／髒污掛鉤（`onBeforeCompile` 注入 `fHash`/`fNoise` 明暗），避免乾淨 CAD 塑膠感。

## 4. 第一批清單（待核對後批次生產）

| id | 名稱 | kind | 補強的真實街景缺口 | 預估三角形上限 |
|---|---|---|---|---|
| ac_outdoor_unit | 冷氣室外機 | wall | 現為單一 box，無前格柵/側通風孔/風扇中樞 | 300 |
| park_bench | 公園長椅 | floor | 現為 box 拼成的簡化長椅，無靠背傾斜與 U 型腳架 | 350 |
| manhole_cover | 人孔蓋 | floor | 現為 shader 繪製的圓盤，無凸緣與格紋 | 200 |
| street_lamp | 路燈燈柱 | floor | 現為圓柱 + 燈頭 box，無燈臂/燈罩細節 | 400 |
| drainage_grate | 排水溝蓋 | floor | 現為線性凹槽，無格紋與凸緣 | 200 |
| power_box | 戶外電箱/變電箱 | wall | 現為單一 box，無門板/通風孔/鎖孔 | 300 |
| bicycle_rack | YouBike 車架/停車架 | floor | 現為簡單支架，無鎖孔與支撐結構 | 300 |
| trash_bin | 戶外垃圾桶 | floor | 現為圓柱，無蓋頂/提手 | 250 |
| sign_post | 路名牌立柱 | floor | 現為懸臂上的牌，無立柱底座 | 150 |
| tree_grate | 樹穴格柵 | floor | 現為平面格柵，無凸緣與排水孔 | 150 |

## 5. 預算表（Ring 0 子格 225×225 m）

以起點大安森林公園附近一格為基準（OSM 建築約 37–88 棟/子格，冷氣室外機約 1–2/棟）：

| 類別 | 每子格數量（估） | 每件三角形上限 | 每子格新增三角形 | Draw Call |
|---|---|---|---|---|
| 冷氣室外機 | 50–100 | 300 | 15,000–30,000 | 1（InstancedMesh） |
| 長椅 | 5–15 | 350 | 1,750–5,250 | 1 |
| 其餘 8 類合計 | 20–60 | 250 | 5,000–15,000 | 8 |
| **合計** | | | **~22,000–50,000** | **+10** |

現況基準（`__perfStats`，13/13 就緒）：`calls: 936`、`triangles: 4,169,517`、`geometries: 380`、`textures: 22`。
導入後預估：`calls` 約 +10–20（每子格每類 1 個 InstancedMesh）、`triangles` 每子格 +22k–50k（全島 Ring 0 約 10 個子格 → 全域 +220k–500k，約佔總三角形數的 5–12%）。材質槽位每資產 `<= 3`，不新增貼圖（沿用 `surfaces.js` PBR 集合）。

## 6. 金絲雀樣本實測（2027-01-02）

| 項目 | ac_outdoor_unit | park_bench |
|---|---|---|
| `eval --strict` | ok（watertight, genus 0） | ok（watertight, genus 1） |
| `inspect --yup` bbox (Y-up, GLB POSITION) | min [-0.40, 0, -0.45]..max [0.40, 0.53, 0]，size [0.80, 0.53, 0.45] | min [-0.90, 0, -0.225]..max [0.90, 0.582, 0.263]，size [1.80, 0.582, 0.488] |
| 三角形數 | 232 | 264 |
| 材質槽位 | 3（body / dark / dark） | 3（wood / wood / iron） |
| 預覽 | `assets/sculta/preview/ac_outdoor_unit.png`（quad 視角，比例與結構目視通過） | `assets/sculta/preview/park_bench.png`（quad 視角，比例與結構目視通過） |

## 7. 後續（待核對後）

1. 批次生成清單中其餘 8 類資產，逐件 `eval --strict` + `inspect --yup` 驗證。
2. `district.js` Ring 0 整合：`addBuilding`/`addFurniture` 改用 `GLTFLoader` 載入 `manifest.json` 指定的 `.glb`，拆出幾何與材質後以 `InstancedMesh` 批次渲染，保留世界座標粗糙度/髒污掛鉤。
