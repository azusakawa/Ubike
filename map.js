// map.js — 地圖:高解析暈渲底圖(地形+河湖+公路鐵路)、右上小地圖、M 鍵放大地圖(拖曳/縮放/點擊導航)
import * as W from './world.js';

const B = W.BOUNDS;
export const X0 = W.wx(B.lonW), Z0 = W.wz(B.latN);
export const SX = W.wx(B.lonE) - X0, SZ = W.wz(B.latS) - Z0;
const MPP = 200; // 底圖 1 px = 200 m(世界座標 1 單位 = 1 m)
const BW = Math.ceil(SX / MPP), BH = Math.ceil(SZ / MPP);
const MINI_W = 210, MINI_H = 270;
const BIG_ZMIN = 1, BIG_ZMAX = 6;
let base = null, miniBase = null, miniDpr = 0;

const PAL = [
  [50, [126, 176, 104]], [300, [96, 150, 82]], [1200, [56, 110, 62]],
  [2200, [92, 100, 70]], [3000, [126, 122, 108]], [3550, [172, 170, 165]], [1e9, [240, 242, 246]],
];
function terrainRGB(h) { for (const [m, c] of PAL) if (h < m) return c; return PAL[PAL.length - 1][1]; }

export function buildMapBase() {
  const c = document.createElement('canvas'); c.width = BW; c.height = BH;
  const g = c.getContext('2d');
  const img = g.createImageData(BW, BH), d = img.data;
  let prev = new Float32Array(BW), cur = new Float32Array(BW);
  // 暈渲:光從西北來,垂直誇張 3.2 倍(僅地圖視覺)
  const shadeRow = (iy, row, next) => {
    const o = iy * BW * 4;
    for (let ix = 0; ix < BW; ix++) {
      const h = row[ix], p = o + ix * 4;
      if (h < 0) { d[p] = 24; d[p + 1] = 70; d[p + 2] = 108; d[p + 3] = 255; continue; }
      const col = terrainRGB(h);
      const l = row[ix > 0 ? ix - 1 : 0], r = row[ix < BW - 1 ? ix + 1 : BW - 1];
      const nx = -(r - l) / (2 * MPP) * 3.2, nz = -(next ? next[ix] - h : 0) / MPP * 3.2;
      const len = Math.hypot(nx, 1, nz);
      const shade = Math.min(1.28, Math.max(0.58, (nx * -0.42 + 0.76 + nz * -0.49) / len / 0.76));
      d[p] = Math.min(255, col[0] * shade); d[p + 1] = Math.min(255, col[1] * shade);
      d[p + 2] = Math.min(255, col[2] * shade); d[p + 3] = 255;
    }
  };
  for (let iy = 0; iy < BH; iy++) {
    const z = Z0 + (iy + 0.5) * MPP;
    for (let ix = 0; ix < BW; ix++) cur[ix] = W.heightAt(X0 + (ix + 0.5) * MPP, z);
    if (iy > 0) shadeRow(iy - 1, prev, cur);
    const t = prev; prev = cur; cur = t;
  }
  shadeRow(BH - 1, prev, null);
  g.putImageData(img, 0, 0);

  // 向量圖層:直接以世界公尺座標繪製
  g.save();
  g.setTransform(1 / MPP, 0, 0, 1 / MPP, -X0 / MPP, -Z0 / MPP);
  const map = W.getMapData();
  const path = (flat, start) => {
    g.beginPath();
    for (let i = start; i + 1 < flat.length; i += 2) {
      const x = W.wx(flat[i]), y = W.wz(flat[i + 1]);
      i === start ? g.moveTo(x, y) : g.lineTo(x, y);
    }
  };
  g.lineJoin = 'round'; g.lineCap = 'round';
  // 湖泊
  g.fillStyle = '#2f7fb8';
  for (const L of map.lakes || []) { path(L.p, 0); g.closePath(); g.fill(); }
  // 河川(只畫主要河川;線寬依真實寬度)
  for (const r of map.rivers || []) {
    const w = r[0];
    if (w < 60) continue;
    g.strokeStyle = w >= 400 ? 'rgba(74,144,196,0.92)' : 'rgba(104,170,212,0.7)';
    g.lineWidth = Math.max(140, Math.min(w, 1400));
    path(r, 1); g.stroke();
  }
  // 鐵路
  g.strokeStyle = 'rgba(64,54,50,0.8)'; g.lineWidth = 130;
  for (const r of map.rails || []) { path(r, 0); g.stroke(); }
  // 公路(國道/省道/主要道路)
  for (const [cls, col, lw] of [['motorway', '#d9792e', 280], ['trunk', '#eda640', 200], ['primary', '#f2e2b4', 140]]) {
    g.strokeStyle = col; g.lineWidth = lw;
    for (const r of (map.roads && map.roads[cls]) || []) { path(r, 0); g.stroke(); }
  }
  g.restore();
  base = c;
  return c;
}

function drawPlayer(g, x, y, heading, r) {
  g.save(); g.translate(x, y); g.rotate(Math.atan2(Math.cos(heading), Math.sin(heading)));
  g.beginPath(); g.moveTo(r * 1.35, 0); g.lineTo(-r * 0.9, r * 0.85); g.lineTo(-r * 0.4, 0); g.lineTo(-r * 0.9, -r * 0.85); g.closePath();
  g.fillStyle = '#ff4f4f'; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.lineJoin = 'round'; g.fill(); g.stroke();
  g.restore();
}
function drawPin(g, x, y, s) {
  g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = s * 0.9; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - s * 2.0); g.stroke();
  g.strokeStyle = '#ffd54a'; g.lineWidth = s * 0.55; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - s * 2.0); g.stroke();
  g.beginPath(); g.arc(x, y - s * 2.5, s, 0, 7);
  g.fillStyle = '#ffd54a'; g.fill(); g.strokeStyle = 'rgba(0,0,0,.65)'; g.lineWidth = 1; g.stroke();
}
function drawLabel(g, text, x, y, color = '#fff') {
  g.font = 'bold 12px "Microsoft JhengHei", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
  g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.78)'; g.strokeText(text, x, y);
  g.fillStyle = color; g.fillText(text, x, y);
}

// ---------- 右上小地圖 ----------
export function drawMini(canvas, st) {
  if (!base) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cw = Math.round(MINI_W * dpr), ch = Math.round(MINI_H * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  if (!miniBase || miniDpr !== dpr) {
    miniBase = document.createElement('canvas'); miniBase.width = cw; miniBase.height = ch; miniDpr = dpr;
    const mg = miniBase.getContext('2d');
    mg.fillStyle = '#18466c'; mg.fillRect(0, 0, cw, ch);
    const fit = Math.min(cw / SX, ch / SZ), dw = SX * fit, dh = SZ * fit;
    mg.imageSmoothingQuality = 'high';
    mg.drawImage(base, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
  }
  const g = canvas.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cw, ch);
  g.drawImage(miniBase, 0, 0);
  const k = Math.min(MINI_W / SX, MINI_H / SZ), ox = (MINI_W - SX * k) / 2, oy = (MINI_H - SZ * k) / 2;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sx = x => ox + (x - X0) * k, sy = z => oy + (z - Z0) * k;
  g.fillStyle = '#fff';
  for (const L of st.landmarks) { g.beginPath(); g.arc(sx(L.x), sy(L.z), 1.8, 0, 7); g.fill(); }
  if (st.dest) drawPin(g, sx(st.dest.x), sy(st.dest.z), 3.2);
  drawPlayer(g, sx(st.px), sy(st.pz), st.heading, 4.2);
}

// ---------- M 鍵放大地圖 ----------
export function createBigMap({ overlay, onNavigate, getState }) {
  const canvas = overlay.querySelector('canvas');
  const foot = overlay.querySelector('.foot');
  const ctx = canvas.getContext('2d');
  const HINT = '拖曳平移 · 滾輪縮放 · 點擊地圖設定導航目的地';
  let open = false, zoom = 2.2, cx = 0, cz = 0, vw = 0, vh = 0, dpr = 1;
  let hover = null, drag = null;

  const view = () => {
    const k = Math.min(vw / SX, vh / SZ) * zoom;
    return { k, ox: vw / 2 - (cx - X0) * k, oy: vh / 2 - (cz - Z0) * k };
  };
  function clampCenter() {
    const k = Math.min(vw / SX, vh / SZ) * zoom, hw = vw / (2 * k), hh = vh / (2 * k);
    cx = hw * 2 >= SX ? X0 + SX / 2 : Math.max(X0 + hw, Math.min(X0 + SX - hw, cx));
    cz = hh * 2 >= SZ ? Z0 + SZ / 2 : Math.max(Z0 + hh, Math.min(Z0 + SZ - hh, cz));
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(devicePixelRatio || 1, 2);
    vw = r.width; vh = r.height;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    draw();
  }
  function nearLandmark(x, z, k, px) {
    const st = getState();
    for (const L of st.landmarks) if (Math.hypot(L.x - x, L.z - z) * k < px) return L;
    return null;
  }
  function updateFoot() {
    if (!hover) { foot.textContent = HINT; return; }
    const { k } = view();
    const L = nearLandmark(hover.x, hover.z, k, 14);
    const hm = Math.round(W.heightAt(hover.x, hover.z));
    foot.textContent = `${L ? L.name + ' · ' : ''}${W.latOf(hover.z).toFixed(4)}°N, ${W.lonOf(hover.x).toFixed(4)}°E · 海拔 ${hm} m`;
  }
  function draw() {
    if (!open || !base) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#18466c'; ctx.fillRect(0, 0, vw, vh);
    const { k, ox, oy } = view();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, ox, oy, SX * k, SZ * k);
    const st = getState();
    const sx = x => ox + (x - X0) * k, sy = z => oy + (z - Z0) * k;
    const inView = (x, y) => x > -40 && y > -40 && x < vw + 40 && y < vh + 40;
    // 景點
    for (const L of st.landmarks) {
      const x = sx(L.x), y = sy(L.z);
      if (!inView(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, 4.2, 0, 7); ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 2.7, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    }
    // 目的地與玩家
    if (st.dest) drawPin(ctx, sx(st.dest.x), sy(st.dest.z), 5);
    drawPlayer(ctx, sx(st.px), sy(st.pz), st.heading, 7);
    // 名稱標籤:放大後全部顯示,縮小時只顯示游標附近的景點;重疊時換位置或略過
    ctx.font = 'bold 12px "Microsoft JhengHei", sans-serif'; ctx.textBaseline = 'middle';
    const boxes = [];
    const place = (text, x, y, color) => {
      const w = ctx.measureText(text).width + 8, h = 15;
      const cand = [[x + 7, y - 8], [x + 7, y + 9], [x - 7 - w, y - 8], [x - 7 - w, y + 9], [x - w / 2, y - 26], [x - w / 2, y + 13]];
      for (const [lx, ly] of cand) {
        if (lx < 2 || ly < 2 || lx + w > vw - 2 || ly + h > vh - 2) continue;
        if (boxes.some(b => lx < b.x + b.w && lx + w > b.x && ly < b.y + b.h && ly + h > b.y)) continue;
        boxes.push({ x: lx, y: ly, w, h });
        drawLabel(ctx, text, lx + 4, ly + h / 2, color);
        return true;
      }
      return false;
    };
    if (st.dest) place('目的地 · ' + (st.dest.name || '自訂點'), sx(st.dest.x), sy(st.dest.z) - 16, '#ffd54a');
    const hovL = hover ? nearLandmark(hover.x, hover.z, k, 14) : null;
    if (hovL && inView(sx(hovL.x), sy(hovL.z)) && !place(hovL.name, sx(hovL.x), sy(hovL.z), '#fff')) {
      drawLabel(ctx, hovL.name, sx(hovL.x) + 7, sy(hovL.z) - 8, '#fff');
    }
    if (zoom >= 2.6) for (const L of st.landmarks) {
      if (L === hovL) continue;
      const x = sx(L.x), y = sy(L.z);
      if (inView(x, y)) place(L.name, x, y, '#fff');
    }
    // 比例尺
    const NICE = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
    let sl = NICE[0]; for (const n of NICE) if (n * k <= 130) sl = n;
    const sw = sl * k, bx = 16, by = vh - 16;
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(bx - 7, by - 23, Math.max(sw + 14, 68), 33);
    ctx.fillStyle = '#fff'; ctx.fillRect(bx, by - 4, sw, 3); ctx.fillRect(bx, by - 8, 3, 7); ctx.fillRect(bx + sw - 3, by - 8, 3, 7);
    ctx.font = '12px "Microsoft JhengHei", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(sl >= 1000 ? (sl / 1000) + ' km' : sl + ' m', bx, by - 11);
    // 指北針
    ctx.save(); ctx.translate(vw - 26, 30);
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(0, 0, 16, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(5, 3); ctx.lineTo(0, 0); ctx.lineTo(-5, 3); ctx.closePath(); ctx.fill();
    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('N', 8, 9);
    ctx.restore();
  }
  function openMap() {
    if (open) return;
    open = true; overlay.hidden = false;
    const st = getState();
    zoom = 2.2; cx = st.px; cz = st.pz;
    hover = null; drag = null;
    foot.textContent = HINT;
    resize(); clampCenter(); draw();
    if (document.pointerLockElement) document.exitPointerLock();
    requestAnimationFrame(resize); // panel 剛顯示時取得正確尺寸
  }
  function close() { if (!open) return; open = false; drag = null; overlay.hidden = true; }

  const localXY = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    drag = { x: e.clientX, y: e.clientY, cx, cz, moved: 0 };
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', e => {
    const [mx, my] = localXY(e), v = view();
    hover = { x: X0 + (mx - v.ox) / v.k, z: Z0 + (my - v.oy) / v.k };
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      cx = drag.cx - dx / v.k; cz = drag.cz - dy / v.k; clampCenter();
    }
    updateFoot(); draw();
  });
  canvas.addEventListener('pointerup', e => {
    if (!drag) return;
    const moved = drag.moved; drag = null; canvas.classList.remove('drag');
    if (moved > 5) return;
    const [mx, my] = localXY(e), v = view();
    const wx = X0 + (mx - v.ox) / v.k, wz = Z0 + (my - v.oy) / v.k;
    if (wx < X0 || wx > X0 + SX || wz < Z0 || wz > Z0 + SZ) return;
    const L = nearLandmark(wx, wz, v.k, 12);
    onNavigate(L ? L.x : wx, L ? L.z : wz, L ? L.name : null);
    close();
  });
  canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('drag'); });
  canvas.addEventListener('pointerleave', () => { if (!drag) { hover = null; updateFoot(); draw(); } });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); e.stopPropagation();
    const [mx, my] = localXY(e), v = view();
    const wx = X0 + (mx - v.ox) / v.k, wz = Z0 + (my - v.oy) / v.k;
    zoom = Math.max(BIG_ZMIN, Math.min(BIG_ZMAX, zoom * Math.exp(-e.deltaY * 0.0016)));
    const nk = Math.min(vw / SX, vh / SZ) * zoom;
    cx = wx - (mx - vw / 2) / nk; cz = wz - (my - vh / 2) / nk;
    clampCenter();
    hover = { x: wx, z: wz }; updateFoot(); draw();
  }, { passive: false });
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
  overlay.querySelector('.close').addEventListener('click', close);
  addEventListener('resize', () => { if (open) resize(); });

  return { open: openMap, close, toggle: () => (open ? close() : openMap()), isOpen: () => open };
}
