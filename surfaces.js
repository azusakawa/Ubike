// surfaces.js — 世界空間程序化 PBR 地表/水面/樹冠材質(不載入貼圖檔;粗糙度、金屬度、凹凸法線皆在 shader 內計算)
import * as THREE from 'three';
import { GLSL_NOISE } from './facade.js';

// ---------- 程序化貼圖(Albedo + Normal + Roughness;無外部圖片) ----------
const waterUniforms = new Set();
let maxAniso = 8;
const anisoTex = [];
export function setMaxAnisotropy(n) {
  maxAniso = Math.max(1, n || 8);
  for (const t of anisoTex) { t.anisotropy = maxAniso; t.needsUpdate = true; }
}
function canvasTexture(size, draw, srgb) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  draw(cv.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
  tex.anisotropy = maxAniso;
  anisoTex.push(tex);
  return tex;
}
const hash2d = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
// 柏油:4 m×4 m 瓷片,骨料顆粒噪點
function asphaltMaps() {
  const S = 256;
  const al = canvasTexture(S, (ctx) => {
    ctx.fillStyle = '#3a3b3e'; ctx.fillRect(0, 0, S, S);
    const img = ctx.getImageData(0, 0, S, S), d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const n = hash2d(x, y) * 2 - 1, o = (y * S + x) * 4;
      d[o] = 58 + n * 14; d[o + 1] = 59 + n * 13; d[o + 2] = 62 + n * 13; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    for (let i = 0; i < 900; i++) { // 亮骨料
      ctx.fillStyle = `rgba(190,192,198,${0.25 + hash2d(i, 1) * 0.4})`;
      ctx.fillRect(hash2d(i, 2) * S, hash2d(i, 3) * S, 1.6, 1.6);
    }
  }, true);
  return { map: al };
}
// 紅/灰磚交錯:1 m×1 m 瓷片,磚 0.24×0.115 m、錯縫
function brickMaps() {
  const S = 256, pxM = S; // 1 m = 256 px
  const bw = 0.24 * pxM, bh = 0.115 * pxM, mortar = Math.max(2, 0.008 * pxM);
  const drawBrick = (ctx, x, y, w, h, tint) => {
    ctx.fillStyle = tint; ctx.fillRect(x, y, w, h);
    for (let i = 0; i < 24; i++) { ctx.fillStyle = `rgba(${hash2d(i + x, y) > 0.5 ? '255,255,255' : '0,0,0'},${0.05 + hash2d(i, x) * 0.08})`; ctx.fillRect(x + hash2d(i, y + 1) * w, y + hash2d(i, x + 2) * h, 1.4, 1.4); }
  };
  const al = canvasTexture(S, ctx => {
    ctx.fillStyle = '#6b6259'; ctx.fillRect(0, 0, S, S); // 磨石子
    let row = 0;
    for (let y = 0; y < S; y += bh, row++) {
      const off = (row % 2) * bw / 2;
      for (let x = -bw; x < S + bw; x += bw) {
        const bx = x + off, by = y;
        if (bx + bw < 0 || by + bh < 0 || bx > S || by > S) continue;
        const th = hash2d(Math.round(bx), Math.round(by));
        const tint = th < 0.36 ? `rgb(${150 + th * 60 | 0},${64 + th * 30 | 0},${50 + th * 20 | 0})` : `rgb(${142 + th * 30 | 0},${138 + th * 30 | 0},${132 + th * 30 | 0})`;
        drawBrick(ctx, bx + mortar / 2, by + mortar / 2, bw - mortar, bh - mortar, tint);
      }
    }
  }, true);
  return { map: al };
}
let asphaltMapsCache = null, brickMapsCache = null;
const getAsphaltMaps = () => asphaltMapsCache || (asphaltMapsCache = asphaltMaps());
const getBrickMaps = () => brickMapsCache || (brickMapsCache = brickMaps());
export function tickWater(t) { for (const u of waterUniforms) u.value = t; }

// 片段共用:全域 roughness/metalness/世界法線 + 標準 PBR 管線掛鉤
const FRAG_HEAD = `varying vec3 vWPos;
varying vec3 vWNrm;
uniform float uTime;
float gRough = 0.9;
float gMetal = 0.0;
vec3 gWorldN = vec3(0.0, 1.0, 0.0);
`;
function vertWorld(shader, extraDecl = '', extraBody = '') {
  shader.vertexShader = extraDecl + 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vWNrm = normalize(mat3(modelMatrix) * objectNormal);
  ${extraBody}`
  );
}
function hookPBR(shader, body, fragDecl = '', pre = '') {
  shader.fragmentShader = FRAG_HEAD + fragDecl + GLSL_NOISE + pre + shader.fragmentShader
    .replace('#include <color_fragment>', `#include <color_fragment>
  {
    vec3 _wn = normalize(vWNrm);
    gRough = 0.9; gMetal = 0.0; gWorldN = _wn;
    ${body}
  }`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(gRough, 0.03, 1.0);`)
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = clamp(gMetal, 0.0, 1.0);`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  normal = normalize(mat3(viewMatrix) * gWorldN) * faceDirection;`);
}

// ---------- 柏油路面(aLat: 正規化橫向位置 ±1,非車道面 999;細節由 4 m 瓷片貼圖提供) ----------
export function roadMaterial() {
  const m = getAsphaltMaps();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.92, metalness: 0.0, map: m.map });
  mat.onBeforeCompile = shader => {
    vertWorld(shader, 'attribute float aLat;\nvarying float vLat;\n', 'vLat = aLat;');
    hookPBR(shader, `{
      float topF = smoothstep(0.55, 0.9, abs(_wn.y));
      if (topF > 0.01) {
        vec2 q = mod(vWPos.xz, 512.0); // 世界座標過大,先摺回小範圍以免雜訊精度流失
        float camD = length(vWPos - cameraPosition);
        float nearF = 1.0 - smoothstep(18.0, 60.0, camD);
        float car = step(abs(vLat), 1.05);
        vec3 c = diffuseColor.rgb;
        // 大尺度修補/磨損色差
        float big = fNoise(q * 0.05) * 0.6 + fNoise(q * 0.155 + 4.3) * 0.4;
        c *= 0.82 + 0.34 * big;
        // 深色柏油修補塊(直邊矩形)
        vec2 pb = q / 6.5, pf = fract(pb), pid = floor(pb);
        float pcut = smoothstep(0.0, 0.02, pf.x) * smoothstep(0.0, 0.02, 1.0 - pf.x) * smoothstep(0.0, 0.02, pf.y) * smoothstep(0.0, 0.02, 1.0 - pf.y);
        float patchMask = step(0.70, fHash(pid + 3.3)) * pcut * car;
        c *= 1.0 - 0.24 * patchMask;
        // 車道中央輪胎壓痕帶(|lat|≈0.55): 略深且較光滑
        float trk = (abs(vLat) - 0.55) / 0.15;
        float track = exp(-trk * trk) * car * (1.0 - patchMask);
        c *= 1.0 - 0.11 * track;
        // 路緣旁泥沙/積塵帶
        float curbDirt = smoothstep(0.86, 1.0, abs(vLat)) * car;
        c = mix(c, c * 0.82 + vec3(0.035, 0.03, 0.022), curbDirt * 0.55);
        float rgh = mix(0.93, 0.70, track);
        rgh = mix(rgh, 0.80, patchMask);
        // 骨料顆粒與亮點由貼圖提供;此處只保留中尺度裂縫
        float cr = abs(fNoise(q * 0.21 + 11.7) - 0.5);
        float crack = (1.0 - smoothstep(0.0, 0.013, cr)) * smoothstep(0.5, 0.72, fNoise(q * 0.06 + 2.1)) * nearF * (1.0 - 0.7 * patchMask);
        c *= 1.0 - 0.42 * crack;
        // 人孔蓋(鑄鐵金屬、格紋、低粗糙度)
        vec2 mc = q / 14.0, mi = floor(mc), mf = (fract(mc) - 0.5) * 14.0;
        vec2 mo = (vec2(fHash(mi + 1.7), fHash(mi + 9.2)) - 0.5) * 7.0;
        vec2 mrel = mf - mo;
        float mdist = length(mrel);
        float mh = step(0.50, fHash(mi + 5.1)) * car;
        float disc = (1.0 - smoothstep(0.33, 0.36, mdist)) * mh;
        float rim = smoothstep(0.28, 0.31, mdist) * (1.0 - smoothstep(0.345, 0.37, mdist)) * mh;
        vec2 gg = abs(fract(mrel / 0.085) - 0.5);
        float grid = smoothstep(0.26, 0.46, max(gg.x, gg.y));
        vec3 iron = vec3(0.085, 0.088, 0.095) * (1.22 - 0.42 * grid * (1.0 - rim));
        c = mix(c, iron, disc);
        c *= 1.0 - 0.30 * (smoothstep(0.36, 0.40, mdist) - smoothstep(0.40, 0.47, mdist)) * mh;
        c *= 1.0 - 0.25 * (1.0 - smoothstep(0.36, 0.47, mdist)) * (1.0 - disc) * mh;
        rgh = mix(rgh, 0.30 + 0.22 * grid, disc);
        float met = mix(0.0, 0.92, disc);
        // 凹凸:骨料顆粒梯度 + 人孔蓋凸起(細顆粒已由貼圖法線提供)
        vec2 dq = vec2(0.04, 0.0);
        float h0 = fNoise(q * 7.0);
        vec2 grad = vec2(fNoise((q + dq.xy) * 7.0) - h0, fNoise((q + dq.yx) * 7.0) - h0) * 1.2 * nearF * (1.0 - 0.5 * track) * (1.0 - disc);
        grad += normalize(mrel + 1e-4) * (disc * 1.1 - rim * 0.4);
        gRough = mix(0.93, rgh, topF);
        gMetal = met * topF;
        gWorldN = normalize(_wn + vec3(-grad.x, 0.0, -grad.y) * topF);
        diffuseColor.rgb = c;
      }
    }`, 'varying float vLat;\n');
  };
  mat.customProgramCacheKey = () => 'road-pbr-v3';
  return mat;
}

// ---------- 人行道(紅/灰磚交錯 + 導盲磚帶,aLat = 距路緣公尺;磚紋由 1 m 瓷片貼圖提供) ----------
export function walkMaterial() {
  const m = getBrickMaps();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.88, metalness: 0.0, map: m.map });
  mat.onBeforeCompile = shader => {
    vertWorld(shader, 'attribute float aLat;\nvarying float vLat;\n', 'vLat = aLat;');
    hookPBR(shader, `{
      float topF = smoothstep(0.55, 0.9, abs(_wn.y));
      if (topF > 0.01) {
        vec2 q = mod(vWPos.xz, 512.0);
        float camD = length(vWPos - cameraPosition);
        float midF = 1.0 - smoothstep(120.0, 380.0, camD);
        float tact = smoothstep(0.50, 0.54, vLat) * (1.0 - smoothstep(0.86, 0.90, vLat));
        vec3 c = diffuseColor.rgb;
        // 污漬與泥土色差(大尺度;磚紋與接縫由貼圖提供)
        float stain = fNoise(q * 0.13 + 7.1) * 0.6 + fNoise(q * 0.45 + 1.9) * 0.4;
        c *= mix(0.86 + 0.26 * stain, 1.0, 1.0 - midF);
        c = mix(c, c * 0.78 + vec3(0.03, 0.026, 0.018), smoothstep(2.15, 2.5, vLat) * 0.5);
        // 導盲磚:黃色凸點
        float dotm = smoothstep(0.44, 0.26, length(fract(q / 0.075) - 0.5));
        vec3 tactC = vec3(0.62, 0.43, 0.08) * (0.86 + 0.30 * dotm);
        c = mix(c, tactC, tact);
        float rgh = mix(0.88, 0.70, tact);
        gRough = mix(0.88, rgh, topF);
        diffuseColor.rgb = c;
      }
    }`, 'varying float vLat;\n');
  };
  mat.customProgramCacheKey = () => 'walk-pbr-v3';
  return mat;
}

// ---------- 公園步道(紅土/石材/木屑) ----------
export function pathMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.94, metalness: 0.0 });
  mat.onBeforeCompile = shader => {
    vertWorld(shader);
    hookPBR(shader, `{
      float topF = smoothstep(0.55, 0.9, abs(_wn.y));
      if (topF > 0.01) {
        vec2 q = mod(vWPos.xz, 512.0);
        float camD = length(vWPos - cameraPosition);
        float nearF = 1.0 - smoothstep(16.0, 52.0, camD);
        float big = fNoise(q * 0.11 + 3.3) * 0.6 + fNoise(q * 0.37) * 0.4;
        vec3 c = diffuseColor.rgb * (0.84 + 0.32 * big);
        float grain = (fNoise(q * 15.0) - 0.5) * 0.22 + (fHash(floor(q * 22.0)) - 0.5) * 0.16;
        c *= 1.0 + grain * nearF;
        float peb = smoothstep(0.78, 0.95, fHash(floor(q * 11.0) + 5.1)) * nearF;
        c += vec3(0.055, 0.05, 0.042) * peb;
        float wet = smoothstep(0.62, 0.85, fNoise(q * 0.17 + 9.4));
        c *= 1.0 - 0.12 * wet * nearF;
        vec2 dq = vec2(0.05, 0.0);
        float h0 = fNoise(q * 6.0);
        vec2 grad = vec2(fNoise((q + dq.xy) * 6.0) - h0, fNoise((q + dq.yx) * 6.0) - h0) * 2.0 * nearF;
        gRough = mix(0.94, mix(0.94, 0.62, wet), topF);
        gWorldN = normalize(_wn + vec3(-grad.x, 0.0, -grad.y) * topF);
        diffuseColor.rgb = c;
      }
    }`);
  };
  mat.customProgramCacheKey = () => 'path-pbr-v1';
  return mat;
}

// ---------- 水面(漣漪法線 + 菲涅爾天空反射 + 破光) ----------
const WATER_HELP = `
float wH(vec2 p, float t) {
  return fNoise(p * 0.055 + vec2(t * 0.11, t * 0.07)) * 0.62 + fNoise(p * 0.31 + vec2(t * 0.46, -t * 0.37)) * 0.38;
}
`;
export function waterMaterial(opts = {}) {
  const { color = 0x2f6fa8, transparent = false, opacity = 1, vertexColors = false, polygonOffset = false } = opts;
  const mat = new THREE.MeshStandardMaterial({
    color, transparent, opacity, vertexColors, side: THREE.DoubleSide, roughness: 0.10, metalness: 0.0,
    ...(polygonOffset ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 } : {}),
  });
  mat.onBeforeCompile = shader => {
    shader.uniforms.uTime = { value: 0 };
    waterUniforms.add(shader.uniforms.uTime);
    vertWorld(shader);
    hookPBR(shader, `{
      vec2 q = mod(vWPos.xz, 4096.0);
      float t = uTime;
      float camD = length(vWPos - cameraPosition);
      float h0 = wH(q, t), hx = wH(q + vec2(0.8, 0.0), t), hz = wH(q + vec2(0.0, 0.8), t);
      float amp = 0.55 + 0.45 * (1.0 - smoothstep(300.0, 3500.0, camD));
      vec2 gr = vec2(hx - h0, hz - h0) / 0.8 * (3.0 * amp);
      gWorldN = normalize(vec3(-gr.x, 1.0, -gr.y));
      vec3 c = diffuseColor.rgb;
      c *= 0.84 + 0.30 * h0;
      float crest = smoothstep(0.66, 0.90, h0 + 0.35 * (hx - h0));
      c += vec3(0.10, 0.15, 0.17) * crest * 0.55 * amp;
      // 掠射角的天空反射
      vec3 vd = normalize(cameraPosition - vWPos);
      float fres = pow(1.0 - clamp(vd.y, 0.0, 1.0), 3.2);
      c = mix(c, vec3(0.40, 0.58, 0.72), fres * 0.42);
      diffuseColor.rgb = c;
      gRough = 0.05 + 0.14 * (1.0 - smoothstep(0.35, 0.75, h0)) + 0.05 * fres;
      gMetal = 0.0;
    }`, '', WATER_HELP);
  };
  mat.customProgramCacheKey = () => 'water-pbr-v2';
  return mat;
}

// ---------- 地形(PBR:頂點色地覆 + 中近尺度噪點明暗 + 凹凸法線與粗糙度變化) ----------
export function terrainMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0 });
  mat.onBeforeCompile = shader => {
    vertWorld(shader);
    hookPBR(shader, `{
      vec2 q = mod(vWPos.xz, 16384.0);
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(220.0, 1300.0, camD);
      float midF = 1.0 - smoothstep(2200.0, 8000.0, camD);
      vec3 c = diffuseColor.rgb;
      float veg = smoothstep(0.015, 0.07, c.g - max(c.r, c.b));
      // 中尺度:田野/林相/都市地塊拼貼
      float ptn = fNoise(q * 0.008) * 0.6 + fNoise(q * 0.026 + 3.7) * 0.4;
      c *= 1.0 + (ptn - 0.5) * 0.32 * midF * (0.45 + 0.55 * veg);
      // 近尺度:草地/樹冠斑駁 + 都市水泥細紋
      float fine = fNoise(q * 0.16 + 9.1) * 0.6 + fNoise(q * 0.63 + 1.3) * 0.4;
      c *= 1.0 + (fine - 0.5) * (0.30 * veg + 0.10 * (1.0 - veg)) * nearF;
      float sp = (fHash(floor(q * 1.9)) - 0.5) * nearF;
      c *= 1.0 + sp * 0.12 * veg;
      // 凹凸:高度場梯度(近景才明顯)
      vec2 dq = vec2(2.0, 0.0);
      float h0 = fNoise(q * 0.16 + 9.1) * 0.6 + fNoise(q * 0.63 + 1.3) * 0.4;
      vec2 grad = vec2(fNoise((q + dq.xy) * 0.16 + 9.1) * 0.6 + fNoise((q + dq.xy) * 0.63 + 1.3) * 0.4 - h0,
                       fNoise((q + dq.yx) * 0.16 + 9.1) * 0.6 + fNoise((q + dq.yx) * 0.63 + 1.3) * 0.4 - h0) * 0.9 * nearF;
      gWorldN = normalize(_wn + vec3(-grad.x, 0.0, -grad.y));
      gRough = 0.95 + 0.1 * (fNoise(q * 0.3) - 0.5) * 2.0;
      diffuseColor.rgb = c;
    }`);
  };
  mat.customProgramCacheKey = () => 'terrain-pbr-v1';
  return mat;
}

// ---------- 樹冠(PBR:多層葉簇斑駁 + 葉片粗糙度變化) ----------
export function foliageMaterial() {
  const mat = new THREE.MeshStandardMaterial({ flatShading: true, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.0 });
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
  #ifdef USE_INSTANCING
    vWPos = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
    vWNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
  #else
    vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vWNrm = normalize(mat3(modelMatrix) * objectNormal);
  #endif`);
    shader.fragmentShader = 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + GLSL_NOISE + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
    {
      vec2 fq = mod(vWPos.xz, 1024.0);
      float n = fNoise(fq * 0.85 + vWPos.y * 0.7) * 0.6 + fNoise(fq * 2.7 + vWPos.y * 2.1) * 0.4;
      float sp = fHash(floor(fq * 6.5 + vWPos.y * 4.5));
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(45.0, 140.0, camD);
      diffuseColor.rgb *= 0.72 + 0.52 * n + (sp - 0.5) * 0.24 * nearF;
      diffuseColor.rgb += vec3(0.030, 0.048, 0.012) * smoothstep(0.55, 0.9, n);
    }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    roughnessFactor = clamp(0.82 + 0.2 * (fNoise(mod(vWPos.xz, 1024.0) * 0.85 + vWPos.y * 0.7) - 0.5), 0.03, 1.0);`);
  };
  mat.customProgramCacheKey = () => 'foliage-pbr-v1';
  return mat;
}
