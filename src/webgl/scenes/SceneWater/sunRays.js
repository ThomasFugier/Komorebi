const sunlight = /* glsl */`
uniform float uRayCloudCover;
uniform float uRayTime;
uniform vec3 uRaySunDirection;

float rayGlow(float x, float width) {
  float q = x / width;
  return exp(-q * q);
}

vec3 sunRayColor(vec2 uv) {
  float daylight = smoothstep(0.68, 0.83, uExposure);
  float clear = 1.0 - smoothstep(0.035, 0.38, uRayCloudCover);
  float strength = daylight * clear;
  if (strength < 0.001) return vec3(0.0);

  float sourceX = clamp(0.48 + uRaySunDirection.x * 0.49, 0.13, 0.83);
  float down = 1.105 - uv.y;
  float fan = (uv.x - sourceX) / (down + 0.20);
  float tilt = -uRaySunDirection.x * 0.46 + sin(uRayTime * 0.31) * 0.017;
  float ray = fan - tilt;
  float falloff = 1.0 - smoothstep(0.17, 0.84, down);
  float shafts = rayGlow(ray + 0.171, 0.032) * 0.48
    + rayGlow(ray + 0.046, 0.046) * 0.93
    + rayGlow(ray - 0.046, 0.020) * 0.57
    + rayGlow(ray - 0.124, 0.033) * 0.32;
  float glow = rayGlow(ray, 0.29) * (1.0 - smoothstep(0.13, 0.51, down));
  vec3 gold = vec3(1.0, 0.91, 0.73) * (shafts * falloff * 0.095 + glow * 0.022);

  float radius = length(vec2((uv.x - sourceX) * 0.90, down));
  float arc = radius - 0.318;
  vec3 prism = vec3(rayGlow(arc - 0.014, 0.020), rayGlow(arc, 0.019), rayGlow(arc + 0.015, 0.021));
  prism *= rayGlow(ray - 0.068, 0.215) * vec3(1.0, 0.77, 0.87) * 0.022;
  return (gold + prism) * strength;
}
`;

export function installSunRays(postfx, clock, atmosphere) {
  const material = postfx.compositeMat;
  const gradeStart = 'c = uToneMapping ?';
  if (!material.fragmentShader.includes(gradeStart)) return;
  if (!material.uniforms.uRayCloudCover) {
    material.fragmentShader = material.fragmentShader
      .replace('void main()', sunlight + '\nvoid main()')
      .replace(gradeStart, 'c += sunRayColor(vUv);\n    ' + gradeStart);
    material.needsUpdate = true;
  }
  material.uniforms.uRayTime = clock;
  material.uniforms.uRayCloudCover = atmosphere.cloudCover;
  material.uniforms.uRaySunDirection = atmosphere.sunDirection;
}
