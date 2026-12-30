# 真實場景打磨 實作計畫

1. `tools/bake-local.js`：新增 `pois` Overpass 查詢與輸出；用 `--cache C:\Users\k8802\AppData\Local\Temp\opencode\osm-local-cache` 重烘 `mapdata/local.json`；檢查各類數量。
2. `local.js`：建物理狀態（surf／obs／crowns／nlsc）、`groundAt`、`resolveMove`、`cameraBlocked`、`registerNlscRoofs`；樹木與地面改用 `groundAt`；加入街道家具 InstancedMesh 與碰撞圓；`buildLocal` 回傳前完成索引。
3. `nlsc-buildings.js`：`loadBuildings` 註冊屋頂三角面。
4. `index.html`：移動改 `resolveMove`、車高 `groundAt`、pitch/roll、相機 `cameraBlocked`、卡住減速。
5. 驗證：`node --check`；`shot.mjs` 測碰撞、貼地、相機；截圖看街道家具；更新 README；commit/push；Pages 驗證。
