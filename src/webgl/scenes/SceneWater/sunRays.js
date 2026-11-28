import { Matrix3, Matrix4 } from 'three';

const sunlight = /* glsl */`
uniform float uRayCloudCover;
uniform float uRaySunPower;
uniform float uRayMoonPower, uRayStarlight;
uniform float uRayTime;
uniform vec3 uRaySunDirection, uRayMoonDirection;
uniform mat4 uRayViewToWorld;
uniform mat3 uRayWorldToView;
uniform mat4 uRaySunProjection;
uniform highp sampler2DShadow uRaySunDepth;

float rayGlow(float x, float width) {
  float q = x / width;
  return exp(-q * q);
}

float rayHash(vec2 p) {
  vec3 v = fract(p.xyx * 0.1031);
  v += dot(v, v.yzx + 33.33);
  return fract((v.x + v.y) * v.z);
}

float rayNoise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rayHash(cell), rayHash(cell + vec2(1.0, 0.0)), f.x),
    mix(rayHash(cell + vec2(0.0, 1.0)), rayHash(cell + vec2(1.0, 1.0)), f.x), f.y);
}

float litAir(vec3 position) {
  vec3 p = (uRaySunProjection * vec4(position, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
  return texture(uRaySunDepth, vec3(p.xy, p.z - 0.0011));
}

// Integrate the light between the water and the upper canopy along the camera ray.
float canopyTransmission(vec2 uv, float drift) {
  vec2 screen = uv * 2.0 - 1.0;
  vec4 from = uRayViewToWorld * vec4(screen, -1.0, 1.0);
  vec4 to = uRayViewToWorld * vec4(screen, 1.0, 1.0);
  vec3 origin = from.xyz / from.w;
  vec3 ray = to.xyz / to.w - origin;
  ray /= ray.y;
  vec3 base = origin - ray * origin.y;
  float light = 0.0;
  for (int i = 0; i < 5; i++) {
    float height = 0.4 + (float(i) + drift) * 0.87;
    light += litAir(base + ray * height);
  }
  return light * 0.2;
}

vec3 canopyRays(vec2 uv) {
  float clear = 1.0 - smoothstep(0.025, 0.42, uRayCloudCover);
  bool moon = uRaySunPower < 0.035;
  float strength = moon
    ? 0.78 * smoothstep(0.055, 0.74, uRayMoonPower) * uRayStarlight * clear
    : smoothstep(0.66, 0.83, uExposure) * smoothstep(0.13, 0.67, uRaySunPower) * clear;
  if (strength < 0.001) return vec3(0.0);

  vec2 screen = uv * 2.0 - 1.0;
  float reach = max(abs(screen.x), abs(screen.y));
  if (reach < 0.18) return vec3(0.0);
  vec2 size = vec2(textureSize(tMap, 0));
  vec2 radial = screen * size / min(size.x, size.y);
  vec2 outward = normalize(radial);

  // Each patch of light recedes toward the center, just like an individual drop.
  const float SECTORS = 7.0;
  const float TAU = 6.283185;
  float sector = (atan(outward.y, outward.x) - 0.19) * (SECTORS / TAU) + 0.5;
  float slot = mod(floor(sector), SECTORS);
  vec2 lane = vec2(slot, 9.1);
  float offset = (rayHash(lane) - 0.5) * 0.43;
  float sway = sin(uRayTime * 0.23 + slot * 1.71) * 0.020;
  float local = fract(sector) - 0.5;
  float angle = (local - offset - sway) * (TAU / SECTORS);
  float sectorFade = 1.0 - smoothstep(0.32, 0.50, abs(local));

  float lengthVariation = rayHash(lane + 4.3);
  float end = mix(0.16, 0.48, lengthVariation);
  float pool = smoothstep(end, end + 0.48, reach) * sectorFade;
  float width = mix(0.068, 0.13, rayHash(lane + 11.8));
  float spread = rayGlow(angle, width * 1.2) * pool;
  if (spread < 0.002) return vec3(0.0);

  vec3 direction = moon ? uRayMoonDirection : uRaySunDirection;
  vec2 bearing = (uRayWorldToView * vec3(direction.x, 0.0, direction.z)).xy;
  float bias = dot(outward, bearing / max(0.001, length(bearing)));
  float facing = smoothstep(-0.62, 0.94, bias);
  float directionWeight = mix(0.83, mix(0.43, 1.27, facing), smoothstep(0.04, 0.60, length(bearing)));

  vec2 air = vec2(angle * 9.0 + slot * 1.7, reach * 4.2);
  float density = rayNoise(air + vec2(uRayTime * 0.052, -uRayTime * 0.072));
  float shaft = angle + (density - 0.5) * 0.012;
  float lead = rayGlow(shaft + width * 0.25, width * 0.34)
    * smoothstep(end + 0.08, end + 0.51, reach);
  float satellite = rayGlow(shaft - width * 0.45, width * 0.26)
    * smoothstep(end + 0.20, end + 0.51, reach);
  float side = rayGlow(shaft + width * 0.62, width * 0.16)
    * smoothstep(end + 0.23, end + 0.52, reach);
  float transmission = canopyTransmission(uv, 0.44 + 0.12 * density);
  float haze = spread * mix(0.009, 0.022, density);
  float strands = lead * 0.063 + satellite * 0.040 + side * 0.021;
  float beams = strands * sectorFade * mix(0.59, 1.0, density) * mix(0.48, 1.13, rayHash(lane + 53.0));
  vec3 tint = moon ? vec3(1.0, 0.90, 0.70) : vec3(1.0, 0.88, 0.74);
  vec3 shaftsColor = tint * (haze + beams * mix(moon ? 0.43 : 0.26, 1.0, transmission)) * directionWeight;
  if (moon) return shaftsColor * strength;

  float arc = reach - 0.74;
  vec3 prism = vec3(rayGlow(arc - 0.019, 0.031), rayGlow(arc, 0.026), rayGlow(arc + 0.019, 0.031));
  prism *= spread * facing * vec3(1.0, 0.76, 0.86) * 0.008;
  return (shaftsColor + prism) * strength;
}
`;

export function installSunRays(postfx, clock, atmosphere, camera) {
  const material = postfx.compositeMat;
  const gradeStart = 'c = uToneMapping ?';
  const viewToWorld = new Matrix4();
  const worldToView = new Matrix3();
  function resize(view = camera) {
    viewToWorld.multiplyMatrices(view.matrixWorld, view.projectionMatrixInverse);
    worldToView.setFromMatrix4(view.matrixWorldInverse);
  }
  resize();
  if (!material.fragmentShader.includes(gradeStart)) return resize;
  if (!material.uniforms.uRayCloudCover) {
    material.fragmentShader = material.fragmentShader
      .replace('void main()', sunlight + '\nvoid main()')
      .replace(gradeStart, 'c += canopyRays(vUv);\n    ' + gradeStart);
    material.needsUpdate = true;
  }
  material.uniforms.uRayTime = clock;
  material.uniforms.uRayCloudCover = atmosphere.cloudCover;
  material.uniforms.uRaySunPower = atmosphere.sunPower;
  material.uniforms.uRaySunDirection = atmosphere.sunDirection;
  material.uniforms.uRayMoonPower = atmosphere.moonPower;
  material.uniforms.uRayMoonDirection = atmosphere.moonDirection;
  material.uniforms.uRayStarlight = atmosphere.starlight;
  material.uniforms.uRaySunProjection = atmosphere.sunProjection;
  material.uniforms.uRaySunDepth = atmosphere.sunDepth;
  material.uniforms.uRayViewToWorld = { value: viewToWorld };
  material.uniforms.uRayWorldToView = { value: worldToView };
  return resize;
}
