# 全台場景統一升級 實作計畫

1. 工具：`tools/bake-urban.js`（place 節點 → `mapdata/urban.json`）；`tools/bake-sectors.js`（3×3 起點街廓 → `mapdata/sectors/`，`--cache`、`--center lon,lat --half n`）。執行並檢查輸出。
2. `world.js`：載入 urban 遮罩、地形著色；`buildRoads` 只畫 motorway/trunk 並註冊橋面高度網格，匯出 `roadDeckAt`。
3. `local.js` 重寫為物理核心：owner 可卸載網格（surf/obs/crowns）、NLSC 牆段＋屋頂註冊、`nlscRoofAt`、`groundAt(x,z,yRef)`、`resolveMove`、`cameraBlocked`、註冊 API。
4. `district.js`：街廓幾何與物理註冊（建築女兒牆/屋突/騎樓、鋪面、人行道、標線/斑馬線、樹與家具清除、InstancedMesh）。
5. `sectors.js`：900 m 方格管理、預烘種子優先、Overpass 抓取解析裁切、IndexedDB、佇列/退避、卸載、HUD。
6. `nlsc-buildings.js`：移除裁切、註冊牆段/屋頂。
7. `index.html`：啟動順序、HUD 樣式、`updateSectors`、`groundAt` yRef、`__ubike` 測試介面。
8. 清理舊 `local.json`/`bake-local.js`；更新 README。
9. 驗證：`node --check`；本地 `shot.mjs`（大安+NLSB、台中動態街廓、碰撞、貼地、清除、FPS、console）；commit/push；Pages 驗證。
