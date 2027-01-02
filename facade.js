// facade.js — 程序化立面: 窗框+玻璃漸層+窗台、外牆磁磚/水泥雜訊、一樓店面、玻璃帷幕、草地噪點
import * as THREE from 'three';
import { usePBRSet } from './surfaces.js';

export const GLSL_NOISE = `
// 世界座標達 1e5 公尺級:先用小乘數降階再混合,避免大數相乘讓 fract 失去精度(雜訊整片變平)
float fHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

export function facadeMaterial({ vertexColors = true, side = THREE.DoubleSide, key = 'default', meta = true, subId = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors, side, roughness: 0.9, metalness: 0.0 });
  usePBRSet(mat, 'tile', ['map']);
  mat.userData.shaders = [];
  mat.onBeforeCompile = shader => {
    mat.userData.shaders.push(shader);
    if (subId) shader.uniforms.uSubHidden = { value: new Array(16).fill(0) };
    shader.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying vec3 vMeta;\n' +
      (meta ? 'attribute vec3 aMeta;\n' : '') + (subId ? 'attribute float aSubId;\nvarying float vSubId;\n' : '') + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vWNormal = normalize(mat3(modelMatrix) * objectNormal);
  vMeta = ${meta ? 'aMeta' : 'vec3(-100000.0, 0.0, 0.0)'};${subId ? '\n  vSubId = aSubId;' : ''}`
      );
    shader.fragmentShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying vec3 vMeta;\nfloat facadeRough = 0.9;\nfloat facadeMetal = 0.0;\n' + (subId ? 'uniform float uSubHidden[16];\nvarying float vSubId;\n' : '') + GLSL_NOISE +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        (subId ? '#include <color_fragment>\n    if (uSubHidden[int(vSubId)] > 0.5) discard;\n    {\n' : '#include <color_fragment>\n  {\n') + `
    vec3 fn = normalize(vWNormal);
    float wall = 1.0 - smoothstep(0.45, 0.8, abs(fn.y));
    if (wall > 0.01) {
      float u = mod(dot(vWPos.xz, normalize(vec2(-fn.z, fn.x) + vec2(1e-4, 0.0))), 512.0);
      float y = vWPos.y;
      float baseY = vMeta.x, style = vMeta.y; // style: 0米白 1淺灰 2淡卡其 3暗紅磚 4玻璃帷幕
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(22.0, 55.0, camD);
      float grnd = (1.0 - smoothstep(baseY + 3.2, baseY + 3.55, y)) * step(baseY - 2.0, y);
      vec3 base = diffuseColor.rgb;
      vec3 wallCol = base;
      wallCol *= mix(vec3(1.0), texture2D(map, vMapUv).rgb * 1.35, 0.45); // 瓷片贴图(世界坐标 4 m 瓷片 uv)
      // 外牆質感: 低對比雜訊 + 雨痕/髒污 + 二丁掛格線 / 暗紅磚錯縫
      float grain = (fNoise(vec2(u, y) * 4.7) - 0.5) * 0.10 + (fNoise(vec2(u, y) * 19.0) - 0.5) * 0.05;
      float streak = (fNoise(vec2(u * 1.6, y * 0.22) + 3.1) - 0.5) * 0.11 + (fNoise(vec2(u * 0.55, y * 0.05 + 7.7)) - 0.5) * 0.12;
      wallCol *= 1.0 + grain * (0.7 + 0.5 * nearF) + streak;
      wallCol *= 0.93 + 0.07 * smoothstep(baseY - 0.5, baseY + 1.1, y); // 牆腳濺污
      if (y > baseY + 2.0) wallCol *= 0.97 + 0.03 * smoothstep(baseY + 2.0, baseY + 14.0, y);
      if (style > 2.5 && style < 3.5) {
        vec2 bc = vec2(u / 0.46, y / 0.17);
        bc.x += 0.5 * mod(floor(bc.y), 2.0);
        vec2 bf = abs(fract(bc) - 0.5);
        float mortar = smoothstep(0.43, 0.5, max(bf.x, bf.y * 0.75));
        wallCol = mix(wallCol * 1.10, wallCol * 0.72, mortar * nearF);
        wallCol *= 0.92 + 0.16 * fHash(floor(bc));
      } else {
        vec2 tc = abs(fract(vec2(u / 0.23, y / 0.075)) - 0.5);
        float tile = smoothstep(0.40, 0.5, max(tc.x, tc.y));
        wallCol *= 1.0 - 0.09 * tile * nearF;
      }
      // 樓上窗戶(樓層自 baseY+3.6 起算): 深色外框 + 上深下淺藍灰玻璃 + 中央窗櫺 + 窗台高光
      vec2 fc = vec2(u / 2.7, (y - baseY - 3.6) / 3.2);
      vec2 f = fract(fc), id = floor(fc);
      float winH = fHash(id + style * 13.7);
      float frame = step(0.15, f.x) * step(f.x, 0.85) * step(0.20, f.y) * step(f.y, 0.82);
      float glass = step(0.21, f.x) * step(f.x, 0.79) * step(0.26, f.y) * step(f.y, 0.76);
      float gTop = clamp((f.y - 0.26) / 0.50, 0.0, 1.0);
      vec3 glassCol = mix(vec3(0.15, 0.23, 0.30), vec3(0.025, 0.045, 0.075), gTop);
      glassCol = glassCol * (0.85 + 0.3 * gTop) + vec3(0.05, 0.07, 0.09) * winH + vec3(0.05, 0.06, 0.07) * (1.0 - gTop);
      // 部分窗戶拉下窗簾/百葉(上半部淺灰)
      float blind = step(0.72, fHash(id + 5.3 + style * 2.1));
      glassCol = mix(glassCol, vec3(0.40, 0.38, 0.33) * (0.78 + 0.4 * winH), blind * smoothstep(0.32, 0.62, f.y) * nearF);
      float mull = step(0.485, f.x) * step(f.x, 0.515) * step(0.26, f.y) * step(f.y, 0.76);
      float sill = step(0.16, f.x) * step(f.x, 0.84) * step(0.175, f.y) * step(f.y, 0.215);
      vec3 upCol = mix(wallCol, vec3(0.045, 0.05, 0.06), frame);
      upCol = mix(upCol, glassCol, glass);
      upCol = mix(upCol, vec3(0.045, 0.05, 0.06), mull * glass);
      upCol = mix(upCol, vec3(0.62, 0.64, 0.66), sill);
      // 一樓店面/櫥窗: 明亮淺色牆 + 暖色櫥窗玻璃 + 招牌帶
      float gx = fract(u / 1.9);
      float sGlass = step(0.06, gx) * step(gx, 0.94) * step(baseY + 0.35, y) * step(y, baseY + 2.95);
      float sFrame = step(0.025, gx) * step(gx, 0.975) * step(baseY + 0.27, y) * step(y, baseY + 3.03);
      float sh = fHash(vec2(floor(u / 1.9), style * 3.1));
      vec3 sCol = mix(vec3(0.42, 0.37, 0.27), vec3(0.07, 0.09, 0.11), clamp((y - baseY - 0.35) / 2.6, 0.0, 1.0));
      sCol += vec3(0.06, 0.05, 0.03) * sh;
      vec3 gCol = mix(base, vec3(0.72, 0.70, 0.66), 0.55);
      gCol *= 1.0 + grain;
      gCol = mix(gCol, vec3(0.04, 0.045, 0.05), sFrame);
      gCol = mix(gCol, sCol, sGlass);
      float signBand = step(baseY + 3.08, y) * step(y, baseY + 3.5);
      gCol = mix(gCol, gCol * vec3(0.80, 0.76, 0.68), signBand);
      vec3 regular = mix(upCol, gCol, grnd);
      // 商辦玻璃帷幕
      vec2 oc = vec2(u / 1.55, (y - baseY) / 3.4);
      vec2 of = fract(oc), oid = floor(oc);
      float opane = step(0.055, of.x) * step(of.x, 0.945) * step(0.07, of.y) * step(of.y, 0.93);
      float oh = fHash(oid + 7.3);
      vec3 oGlass = mix(vec3(0.16, 0.25, 0.33), vec3(0.04, 0.075, 0.115), of.y) + vec3(0.07, 0.09, 0.11) * oh;
      vec3 officeCol = mix(vec3(0.06, 0.07, 0.08), oGlass, opane);
      officeCol = mix(officeCol, officeCol * 1.35 + vec3(0.03, 0.025, 0.015), grnd * 0.55);
      diffuseColor.rgb = mix(regular, officeCol, step(3.5, style));
      // 玻璃區低粗糙度、牆面高粗糙度(玻璃帷幕整片為玻璃)
      float glassMask = max(glass * (1.0 - blind), opane * step(3.5, style));
      facadeRough = mix(0.92, 0.16, glassMask);
      facadeMetal = mix(0.0, 0.25, glassMask);
    } else {
      // 屋頂: 瀝青防水層/水泥粉刷的日曬斑駁
      vec2 rq = mod(vWPos.xz, 512.0);
      diffuseColor.rgb *= 1.02 + 0.10 * fNoise(rq * 0.35) + 0.04 * (fNoise(rq * 1.7) - 0.5);
      facadeRough = 0.95; facadeMetal = 0.0;
    }
  }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n    roughnessFactor = facadeRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n    metalnessFactor = facadeMetal;');
  };
  mat.customProgramCacheKey = () => 'facade-pbr-v1-' + key;
  return mat;
}

export function greenMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.95, metalness: 0.0 });
  usePBRSet(mat, 'grass');
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n  objectNormal = vec3(0.0, 1.0, 0.0);') // 平面綠地/鋪面一律朝上:避免三角切面法線不一造成塊狀明暗
      .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`
      );
    shader.fragmentShader = 'varying vec3 vWPos;\nfloat greenRough = 0.95;\n' + GLSL_NOISE + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  {
    float grassy = smoothstep(0.01, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
    if (grassy > 0.01) {
      vec2 q = mod(vWPos.xz, 1024.0);
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(40.0, 110.0, camD);
      float midF = 1.0 - smoothstep(180.0, 520.0, camD);
      float ptn = fNoise(q * 0.07) * 0.6 + fNoise(q * 0.23 + 4.1) * 0.4;   // 乾濕/修剪區塊
      float n = fNoise(q * 1.9) * 0.6 + fNoise(q * 7.5 + 2.2) * 0.4;         // 草叢團塊
      float sp = fHash(floor(q * 16.0) + 3.1);                               // 草葉亮點
      diffuseColor.rgb *= 1.0 + (ptn - 0.5) * 0.28 * grassy;
      diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.30 * grassy * midF;
      diffuseColor.rgb += vec3(0.035, 0.05, 0.012) * smoothstep(0.78, 0.96, sp) * grassy * nearF;
      diffuseColor.rgb *= 1.0 - 0.15 * smoothstep(0.72, 0.95, fHash(floor(q * 30.0) + 7.7)) * grassy * nearF;
      // 乾黃斑塊
      float dry = smoothstep(0.60, 0.82, fNoise(q * 0.045 + 13.0)) * grassy * midF;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.24, 1.07, 0.72), dry * 0.45);
      greenRough = 0.95 + 0.1 * (fNoise(q * 0.3) - 0.5) * 2.0;
    }
  }`
    ).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n    roughnessFactor = greenRough;');
  };
  mat.customProgramCacheKey = () => 'green-pbr-v1';
  return mat;
}
