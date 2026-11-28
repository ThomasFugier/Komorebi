import { Matrix4 } from 'three';

const sunlight = /* glsl */`
uniform float uRayCloudCover;
uniform float uRaySunPower;
uniform float uRayMoonPower, uRayStarlight;
uniform float uRayTime;
uniform vec3 uRaySunDirection, uRayMoonDirection;
uniform mat4 uRayViewToWorld;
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

  vec3 direction = moon ? uRayMoonDirection : uRaySunDirection;
  float sourceX = clamp(0.47 + direction.x * 0.45, 0.12, 0.84);
  float down = 1.14 - uv.y;
  // Like the rain projection, the pattern expands away from the optical center.
  float height = clamp((uv.y - 0.29) / 0.85, 0.0, 1.0);
  float perspective = mix(0.16, 0.64, height);
  float source = (sourceX - 0.5) / 0.64;
  float sway = sin(uRayTime * 0.24) * 0.012;
  float fan = (uv.x - 0.5) / perspective - source - sway;
  float distanceFade = 1.0 - smoothstep(0.31, 0.91, down);
  float spread = rayGlow(fan + 0.022, 0.39) * distanceFade;
  if (spread < 0.004) return vec3(0.0);

  vec2 air = vec2(fan * 6.2, down * 4.8);
  float airDensity = rayNoise(air + vec2(uRayTime * 0.068, -uRayTime * 0.093));
  float shaft = fan + (airDensity - 0.5) * 0.045;
  float edge = smoothstep(0.13, 0.75, down);
  float shafts = rayGlow(shaft + 0.205, mix(0.037, 0.043, edge)) * 0.38
    + rayGlow(shaft + 0.085, mix(0.067, 0.080, edge)) * 0.68
    + rayGlow(shaft - 0.012, mix(0.022, 0.034, edge)) * 0.38
    + rayGlow(shaft - 0.126, mix(0.037, 0.048, edge)) * 0.55;
  float transmission = canopyTransmission(uv, 0.44 + 0.12 * airDensity);
  float haze = spread * (0.026 + 0.019 * airDensity);
  float beams = shafts * distanceFade * (0.095 + airDensity * 0.037);
  vec3 tint = moon ? vec3(1.0, 0.87, 0.64) : vec3(1.0, 0.88, 0.73);
  vec3 shaftsColor = tint * (haze + beams * mix(moon ? 0.52 : 0.30, 1.0, transmission));
  if (moon) return shaftsColor * strength;

  float radius = length(vec2((uv.x - sourceX) * 0.88, down));
  float arc = radius - 0.36;
  vec3 prism = vec3(rayGlow(arc - 0.020, 0.034), rayGlow(arc, 0.028), rayGlow(arc + 0.020, 0.035));
  prism *= rayGlow(fan - 0.02, 0.29) * vec3(1.0, 0.76, 0.86) * 0.014;
  return (shaftsColor + prism) * strength;
}
`;

export function installSunRays(postfx, clock, atmosphere, camera) {
  const material = postfx.compositeMat;
  const gradeStart = 'c = uToneMapping ?';
  const viewToWorld = new Matrix4();
  function resize(view = camera) {
    viewToWorld.multiplyMatrices(view.matrixWorld, view.projectionMatrixInverse);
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
  return resize;
}
