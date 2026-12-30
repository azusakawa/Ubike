// facade.js — MeshLambertMaterial 加上依世界座標生成的窗格立面(真實建築幾何不變)
import * as THREE from 'three';

export function facadeMaterial({ vertexColors = true, side = THREE.DoubleSide, key = 'default' } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors, side });
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  vWPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vWNormal = normalize(mat3(modelMatrix) * objectNormal);`
    );
    shader.fragmentShader = 'varying vec3 vWPos;\nvarying vec3 vWNormal;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
  {
    vec3 fn = normalize(vWNormal);
    float wall = 1.0 - smoothstep(0.45, 0.8, abs(fn.y));
    if (wall > 0.01) {
      float u = dot(vWPos.xz, normalize(vec2(-fn.z, fn.x) + vec2(1e-4, 0.0)));
      vec2 c = vec2(u / 2.7, vWPos.y / 3.2);
      vec2 f = fract(c);
      vec2 id = floor(c);
      float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.78);
      float h = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
      vec3 glass = mix(vec3(0.035, 0.06, 0.085), vec3(0.16, 0.24, 0.30), h * 0.65);
      diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * wall * 0.82);
    } else {
      diffuseColor.rgb *= 1.06;
    }
  }`
    );
  };
  mat.customProgramCacheKey = () => 'facade-v1-' + key;
  return mat;
}
