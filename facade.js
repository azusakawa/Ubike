// facade.js — 程序化立面: 窗框+玻璃漸層+窗台、外牆磁磚/水泥雜訊、一樓店面、玻璃帷幕、草地噪點
import * as THREE from 'three';

const NOISE_GLSL = `
float fHash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float fNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x), mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

export function facadeMaterial({ vertexColors = true, side = THREE.DoubleSide, key = 'default', meta = true } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors, side });
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying vec3 vMeta;\n' +
      (meta ? 'attribute vec3 aMeta;\n' : '') + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vWNormal = normalize(mat3(modelMatrix) * objectNormal);
  vMeta = ${meta ? 'aMeta' : 'vec3(-100000.0, 0.0, 0.0)'};`
      );
    shader.fragmentShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\nvarying vec3 vMeta;\n' + NOISE_GLSL +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  {
    vec3 fn = normalize(vWNormal);
    float wall = 1.0 - smoothstep(0.45, 0.8, abs(fn.y));
    if (wall > 0.01) {
      float u = dot(vWPos.xz, normalize(vec2(-fn.z, fn.x) + vec2(1e-4, 0.0)));
      float y = vWPos.y;
      float baseY = vMeta.x, style = vMeta.y; // style: 0米白 1淺灰 2淡卡其 3暗紅磚 4玻璃帷幕
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(22.0, 55.0, camD);
      float grnd = (1.0 - smoothstep(baseY + 3.2, baseY + 3.55, y)) * step(baseY - 2.0, y);
      vec3 base = diffuseColor.rgb;
      vec3 wallCol = base;
      // 外牆質感: 低對比雜訊 + 二丁掛格線 / 暗紅磚錯縫
      float grain = (fNoise(vec2(u, y) * 4.7) - 0.5) * 0.10 + (fNoise(vec2(u, y) * 19.0) - 0.5) * 0.05;
      wallCol *= 1.0 + grain * (0.7 + 0.5 * nearF);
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
    } else {
      diffuseColor.rgb *= 1.06;
    }
  }`
      );
  };
  mat.customProgramCacheKey = () => 'facade-v2-' + key;
  return mat;
}

export function greenMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;`
    );
    shader.fragmentShader = 'varying vec3 vWPos;\n' + NOISE_GLSL + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  {
    float grassy = smoothstep(0.01, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
    if (grassy > 0.01) {
      float camD = length(vWPos - cameraPosition);
      float nearF = 1.0 - smoothstep(35.0, 90.0, camD);
      float n = fNoise(vWPos.xz * 2.7) * 0.6 + fNoise(vWPos.xz * 11.0) * 0.4;
      float speck = smoothstep(0.60, 0.80, fHash(floor(vWPos.xz * 9.0))) * nearF;
      diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.18 * grassy;
      diffuseColor.rgb += vec3(0.022, 0.038, 0.010) * speck * grassy;
    }
  }`
    );
  };
  mat.customProgramCacheKey = () => 'green-v1';
  return mat;
}
