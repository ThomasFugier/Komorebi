import { Vector2 } from 'three';

const focus = /* glsl */`
uniform vec2 uTiltShiftTexel;

vec3 focusColor(vec2 uv) {
  vec3 center = texture2D(tMap, uv).rgb;
  float acrossFocus = uv.y - 0.51 + (uv.x - 0.5) * 0.085;
  float falloff = smoothstep(0.215, 0.485, abs(acrossFocus));
  float radius = falloff * mix(3.8, 2.8, step(0.0, acrossFocus));
  if (radius < 0.24) return center;

  vec2 dx = vec2(uTiltShiftTexel.x * radius, 0.0);
  vec2 dy = vec2(0.0, uTiltShiftTexel.y * radius);
  vec3 axial = texture2D(tMap, uv + dx).rgb + texture2D(tMap, uv - dx).rgb
    + texture2D(tMap, uv + dy).rgb + texture2D(tMap, uv - dy).rgb;
  vec2 diagA = (dx + dy) * 0.71;
  vec2 diagB = (dx - dy) * 0.71;
  vec3 diagonal = texture2D(tMap, uv + diagA).rgb + texture2D(tMap, uv - diagA).rgb
    + texture2D(tMap, uv + diagB).rgb + texture2D(tMap, uv - diagB).rgb;
  return center * 0.28 + axial * 0.11 + diagonal * 0.07;
}
`;

export function installTiltShift(postfx) {
  const material = postfx.compositeMat;
  if (material.uniforms.uTiltShiftTexel) return material.uniforms.uTiltShiftTexel.value;
  const source = material.fragmentShader;
  const sceneSample = /texture2D\(\s*tMap\s*,\s*vUv\s*\)\.rgb/;
  const texel = new Vector2();
  if (!sceneSample.test(source)) return texel;

  material.uniforms.uTiltShiftTexel = { value: texel };
  material.fragmentShader = source.replace(sceneSample, 'focusColor(vUv)')
    .replace('void main()', focus + '\nvoid main()');
  material.needsUpdate = true;
  return texel;
}
