import {
  Color, DoubleSide, Float32BufferAttribute, FrontSide, Group, SphereGeometry,
  InstancedMesh, Mesh, Object3D, PlaneGeometry, ShaderMaterial, BufferGeometry, Vector2,
} from 'three';
import { randomStream } from './watershed';
import { sceneLight } from './lighting';
import { makeAquaticPlants } from './aquaticPlants';
import { riverCurrent } from './motion';
import { MAX_SURFACE_RISE } from './wake';
import { castSunShadow, shadowLight } from './sunShadows';

const noise = `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), w.x),
             mix(hash(i + vec2(0., 1.)), hash(i + 1.), w.x), w.y);
}
float patches(vec2 p) {
  return noise(p) * 0.61 + noise(p * 2.14 + 4.) * 0.26 + noise(p * 5.7) * 0.13;
}
`;

const waterSwell = /* glsl */ `
vec3 swellAt(vec2 p, float t, float wind) {
  vec2 a = vec2(1.46, 0.96), b = vec2(-1.17, 1.84), c = vec2(2.78, -1.22);
  float first = dot(p, a) - t * 1.37 + 0.34 * sin(p.y * 0.82 + t * 0.48);
  float second = dot(p, b) - t * 1.12;
  float third = dot(p, c) + t * 1.84 + 0.33 * sin(p.x * 0.87 - t * 0.31);
  vec3 amplitude = vec3(0.010, 0.006, 0.0035) * (0.74 + wind * 0.65);
  float h = dot(sin(vec3(first, second, third)), amplitude);
  vec3 slope = cos(vec3(first, second, third)) * amplitude;
  return vec3(h, a * slope.x + b * slope.y + c * slope.z);
}
`;

const groundVertex = `
#ifdef SURFACE_WAKE
  uniform sampler2D wake;
  uniform vec4 wakeBounds;
  uniform float wakeActive;
  uniform float wakeFade;
  uniform float time;
  uniform float windStrength;
  ${waterSwell}
#endif
attribute float bank;
attribute float floorY;
#ifndef SURFACE_WAKE
  attribute float outcrop;
  varying float rockHeight;
#endif
#ifdef RIVER_CURRENT
  attribute float flowLane;
  varying float currentLane;
#endif
varying vec2 point;
varying float shore;
varying float bottom;
varying float surfaceY;
varying vec3 up;
void main() {
  point = position.xz;
  #ifndef SURFACE_WAKE
    rockHeight = outcrop;
  #endif
  #ifdef RIVER_CURRENT
    currentLane = flowLane;
  #endif
  shore = bank;
  bottom = floorY;
  up = normal;
  vec3 displaced = position;
  #ifdef SURFACE_WAKE
    displaced.y += swellAt(point, time, windStrength).x * smoothstep(0.0, 0.36, shore);
    if (wakeActive > 0.5) {
      float swell = texture2D(wake, (point - wakeBounds.xy) * wakeBounds.zw).r;
      displaced.y += swell * wakeFade * 0.077;
    }
    displaced.y = min(displaced.y, ${MAX_SURFACE_RISE});
  #endif
  surfaceY = displaced.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.);
}
`;

function relief(watershed, x, z, distance) {
  const bank = Math.min(1, Math.abs(distance) * 1.5);
  const basin = Math.max(0, Math.min(1, (distance - 0.48) / 1.48));
  const ridges = Math.sin(x * 0.63 - z * 0.48) * 0.16
    + Math.cos(x * 1.15 + z * 0.81) * 0.095;
  return watershed.bed(x, z) + basin * basin * ridges + bank * (
    Math.sin(x * 2.9 + z * 1.7) * Math.cos(z * 3.1 - x * 0.65) * 0.035
    + Math.sin(x * 0.8 - z * 1.35) * 0.075);
}

function makeLandform(watershed, width, height) {
  const random = randomStream(watershed.seed ^ 668371);
  const roll = random();
  const rugged = roll >= 0.61;
  const count = roll < 0.23 ? 0 : rugged ? 3 : 2;
  const span = Math.min(width, height);
  const formations = [];
  for (let i = 0; i < 460 && formations.length < count; i++) {
    const x = (random() - 0.5) * (width + 0.95);
    const z = (random() - 0.5) * (height + 2.5);
    const bank = -watershed.distance(x, z);
    if (bank < 0.68 || bank > 4.1) continue;
    const projectedZ = z * 0.934 - (rugged ? 0.95 : 0.51);
    if (Math.abs(projectedZ) > height * 0.54) continue;
    if (formations.some(f => Math.hypot(x - f.x, z - f.z) < Math.min(7.0, span * 0.39))) continue;
    const angle = (random() - 0.5) * 2.2;
    const radius = Math.max(1.70, Math.min(3.7, span * 0.18)) * (0.77 + random() * 0.46);
    formations.push({ x, z, cos: Math.cos(angle), sin: Math.sin(angle), radius,
      aspect: 0.53 + random() * 0.23, rise: (rugged ? 2.65 : 1.36) + random() * (rugged ? 1.52 : 0.81),
      phase: random() * Math.PI * 2 });
  }

  function uplift(x, z, shore) {
    if (shore >= 0 || !formations.length) return 0;
    let crest = 0;
    for (const f of formations) {
      const dx = x - f.x, dz = z - f.z;
      const u = (dx * f.cos + dz * f.sin) / f.radius;
      const v = (dz * f.cos - dx * f.sin) / (f.radius * f.aspect);
      const face = Math.hypot(u, v) + Math.sin(5.6 * u + f.phase) * 0.09 + Math.abs(v) * 0.08;
      if (face >= 1) continue;
      const dome = Math.max(0, 1 - face ** 2);
      const ledges = 0.91 + 0.075 * Math.cos(5.9 * v + u * 2.3) + 0.05 * Math.sin(11 * u + f.phase);
      crest = Math.max(crest, f.rise * dome ** 1.46 * ledges);
    }
    const edge = Math.min(1, -shore / 0.95);
    return crest * edge * edge * (3 - 2 * edge);
  }

  const groundAt = (x, z, shore = watershed.distance(x, z)) => relief(watershed, x, z, shore) + uplift(x, z, shore);
  const blocks = [];
  for (const f of formations) {
    const amount = rugged ? 4 : 2;
    for (let i = 0; i < amount; i++) {
      const u = (i / amount - 0.40) * f.radius * 1.42;
      const v = (random() - 0.5) * f.radius * 0.80;
      const x = f.x + u * f.cos - v * f.sin;
      const z = f.z + u * f.sin + v * f.cos;
      const size = f.radius * (0.31 + random() * 0.29);
      if (watershed.distance(x, z) > -size * 0.76) continue;
      blocks.push({ x, z, y: groundAt(x, z) - size * 0.31, angle: Math.atan2(-f.sin, f.cos) + (random() - 0.5) * 0.52,
        sx: size * 1.21, sy: size * (rugged ? 0.84 : 0.68), sz: size * 0.73,
        color: [0x8e9689, 0xa7a494, 0x999989][Math.floor(random() * 3)] });
    }
  }
  return { uplift, groundAt, blocks };
}

function groundGeometry(watershed, width, height, surface, landform) {
  const density = surface ? 7.65 : 6;
  const geometry = new PlaneGeometry(width, height, Math.min(surface ? 258 : 228, Math.ceil(width * density)),
    Math.min(surface ? 191 : 170, Math.ceil(height * density)));
  geometry.rotateX(-Math.PI * 0.5);
  const position = geometry.getAttribute('position');
  const banks = new Float32Array(position.count);
  const floor = new Float32Array(position.count);
  const lanes = surface && watershed.river ? new Float32Array(position.count) : null;
  const outcrops = surface ? null : new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const distance = watershed.distance(x, z);
    banks[i] = distance;
    floor[i] = relief(watershed, x, z, distance);
    if (lanes) lanes[i] = (x - watershed.center(z)) / watershed.riverHalfWidth(z);
    if (outcrops) {
      outcrops[i] = landform.uplift(x, z, distance);
      floor[i] += outcrops[i];
      position.setY(i, floor[i]);
    }
  }
  geometry.setAttribute('bank', new Float32BufferAttribute(banks, 1));
  geometry.setAttribute('floorY', new Float32BufferAttribute(floor, 1));
  if (lanes) geometry.setAttribute('flowLane', new Float32BufferAttribute(lanes, 1));
  if (outcrops) {
    geometry.setAttribute('outcrop', new Float32BufferAttribute(outcrops, 1));
    geometry.computeVertexNormals();
  }
  return geometry;
}

const poolCaustics = /* glsl */`
vec3 causticLight(vec3 world, vec3 normal, float shadow) {
  float depth = -world.y;
  float direct = smoothstep(0.42, 0.90, sunPower) * (1.0 - smoothstep(0.06, 0.62, cloudCover));
  if (depth <= 0.02 || depth > 2.65 || direct <= 0.001) return vec3(0.0);

  vec2 wave = swellAt(world.xz, time, windStrength).yz;
  vec2 projected = world.xz + sunDirection.xz / max(0.55, sunDirection.y) * depth * 0.55;
  projected += wave * (2.8 + depth * 1.1);
  if (wakeActive > 0.5) {
    vec2 perturbation = texture2D(wake, (world.xz - wakeBounds.xy) * wakeBounds.zw).gb;
    projected += perturbation * wakeFade * 0.40 * exp(-depth * 0.62);
  }

  vec2 q = projected * vec2(0.94, 1.10) * mix(1.63, 1.20, smoothstep(0.20, 2.30, depth));
  q += vec2(noise(q * 0.47 + time * 0.072), noise(q * 0.52 - time * 0.056)) * 0.84;
  q += vec2(sin(q.y * 2.1 + q.x * 0.68 + time * 0.49),
    sin(q.x * 2.6 - q.y * 0.71 - time * 0.36)) * 0.23;

  vec2 cell = floor(q), f = fract(q);
  float nearest = 8.0, second = 8.0;
  vec2 nearestSite = vec2(0.0), secondSite = vec2(0.0);
  for (int iz = -1; iz <= 1; iz++) {
    for (int ix = -1; ix <= 1; ix++) {
      vec2 offset = vec2(float(ix), float(iz));
      vec2 seed = cell + offset;
      vec2 phase = vec2(hash(seed + 7.31), hash(seed + 18.74)) * 6.283185;
      vec2 site = offset + 0.5 + 0.34 * sin(phase + vec2(time * 0.55, -time * 0.41));
      vec2 delta = site - f;
      float squared = dot(delta, delta);
      if (squared < nearest) {
        second = nearest;
        secondSite = nearestSite;
        nearest = squared;
        nearestSite = delta;
      } else if (squared < second) {
        second = squared;
        secondSite = delta;
      }
    }
  }

  float gap = sqrt(second) - sqrt(nearest);
  float pixel = clamp(fwidth(gap), 0.007, 0.038);
  float core = 1.0 - smoothstep(0.009, 0.029 + pixel, gap);
  // Keep the spectral offset on the same side of a ridge when its two sites swap order.
  float orientation = dot(secondSite - nearestSite, vec2(0.88, 0.48)) >= 0.0 ? 1.0 : -1.0;
  float split = mix(0.011, 0.021, smoothstep(0.15, 1.30, depth));
  vec3 shifted = abs(vec3(gap * orientation) + vec3(-split, 0.0, split));
  vec3 spectrum = 1.0 - smoothstep(vec3(0.008), vec3(0.026 + pixel), shifted);
  float halo = 1.0 - smoothstep(0.023, 0.084, gap);
  float falloff = smoothstep(0.02, 0.22, depth) * (1.0 - smoothstep(1.20, 2.65, depth));
  float facing = smoothstep(-0.05, 0.80, dot(normal, normalize(sunDirection)));
  float sunlight = smoothstep(1.0 - sunPower * 0.40, 1.0, shadow);
  float dapple = noise(q * 0.87 + vec2(time * 0.12, -time * 0.08));
  float shimmer = mix(0.13, 1.0, smoothstep(0.28, 0.76, dapple));
  vec3 transmission = exp(-vec3(0.23, 0.09, 0.045) * depth);
  vec3 light = vec3(0.66, 0.72, 0.71) * mix(vec3(core), spectrum, 0.35) * 0.57
    + vec3(0.46, 0.61, 0.64) * halo * 0.040;
  return light * transmission * falloff * direct * facing * sunlight * shimmer;
}
`;

const groundFragment = `
uniform float time;
uniform vec2 halfView;
varying float rockHeight;
uniform float wetness;
uniform float windStrength;
uniform sampler2D wake;
uniform vec4 wakeBounds;
uniform float wakeActive;
uniform float wakeFade;
varying vec2 point;
varying float shore;
varying float bottom;
varying vec3 up;
${sceneLight}
${shadowLight}
${noise}
${waterSwell}
${poolCaustics}
float mossClusters(vec2 p) {
  vec2 cell = floor(p);
  float s = hash(cell);
  vec2 q = fract(p) - vec2(0.31 + 0.38 * s, 0.31 + 0.38 * hash(cell + 2.7));
  float cover = 1.0 - smoothstep(0.06, 0.25, length(q * vec2(1.10, 0.85)));
  return step(0.36, s) * cover;
}
void main() {
  vec2 p = point;
  float mottle = patches(p * 0.33);
  float slope = dot(normalize(up), normalize(sunDirection));
  float light = mix(0.83 + 0.24 * max(0.0, slope), 0.95, cloudCover * 0.72);
  vec3 grass = mix(vec3(0.19, 0.42, 0.12), vec3(0.49, 0.67, 0.21), smoothstep(0.15, 0.86, mottle));
  float moss = smoothstep(0.38, 0.78, patches(p * 0.51 + 8.6));
  grass = mix(grass, grass * vec3(0.82, 0.91, 0.82), moss * 0.78);
  grass += mossClusters(p * 0.82) * vec3(0.029, 0.035, 0.016);
  float bank = -shore + (noise(p * 3.4) - 0.5) * 0.085;
  vec3 clay = mix(vec3(0.42, 0.24, 0.15), vec3(0.72, 0.45, 0.26), smoothstep(0.05, 0.37, bank));
  vec3 land = mix(clay, grass, smoothstep(0.24, 0.39, bank));
  land += vec3(0.10, 0.085, 0.018) * (1.0 - smoothstep(0.025, 0.12, abs(bank - 0.405)));
  if (rockHeight > 0.015) {
    float cliff = 1.0 - smoothstep(0.43, 0.91, normalize(up).y);
    float layer = bottom * 9.75 + 1.8 * noise(p * 0.82) + sin(p.x * 1.08 + p.y * 0.74) * 0.81;
    float seam = smoothstep(0.55, 0.95, sin(layer));
    vec3 stone = mix(vec3(0.185, 0.205, 0.192), vec3(0.41, 0.40, 0.33), mottle * 0.61 + 0.25);
    stone *= (0.84 + 0.21 * max(0.0, slope)) * (1.0 - seam * (0.06 + cliff * 0.13));
    float exposure = smoothstep(0.18, 0.93, rockHeight) * (0.56 + 0.44 * cliff);
    float moss = smoothstep(0.49, 0.76, noise(p * 1.81 + bottom * 0.38)) * (1.0 - cliff);
    land = mix(land, stone, exposure * (1.0 - moss * 0.58));
  }
  vec2 screenEdge = abs(p) / halfView;
  land *= 1.0 - 0.135 * smoothstep(0.53, 1.25, length(screenEdge));
  land *= mix(vec3(1.0), vec3(0.69, 0.83, 0.88), wetness);
  float waterColumn = max(0.0, -bottom);
  float sediment = noise(p * 1.33);
  float reliefShade = dot(normalize(up).xz, normalize(sunDirection.xz + vec2(0.001)));
  float strata = clamp(mottle * 0.83 + sediment * 0.23 + reliefShade * 0.24, 0.0, 1.0);
  vec3 sand = mix(vec3(0.26, 0.38, 0.26), vec3(0.49, 0.53, 0.36), strata);
  vec3 shelf = mix(vec3(0.026, 0.145, 0.18), vec3(0.085, 0.28, 0.31), strata);
  vec3 basin = mix(vec3(0.015, 0.048, 0.099), vec3(0.031, 0.12, 0.175), strata);
  vec3 riverbed = mix(sand, shelf, smoothstep(0.07, 0.77, waterColumn));
  riverbed = mix(riverbed, basin, smoothstep(0.56, 2.37, waterColumn));
  riverbed *= 1.0 + reliefShade * 0.30 * smoothstep(0.16, 0.71, waterColumn);
  vec3 bed = vec3(p.x, bottom, p.y);
  vec3 normal = normalize(up);
  float shade = sunVisibility(bed, normal);
  if (shore > 0.0) riverbed += causticLight(bed, normal, shade);
  vec3 base = mix(land, riverbed, smoothstep(-0.015, 0.11, shore));
  gl_FragColor = vec4(litScene(base * light * shade), 1.0);
  #include <colorspace_fragment>
}
`;

const waterFragment = `
uniform float time;
uniform sampler2D wake;
uniform vec4 wakeBounds;
uniform vec2 wakeTexel;
uniform vec2 starOffset;
uniform vec2 halfView;
uniform vec3 moonDirection;
uniform vec2 moonLimb;
uniform float moonPhase;
uniform float moonPower;
uniform float starlight;
uniform float rainAmount;
uniform float wakeActive;
uniform float wakeFade;
uniform vec2 windDirection;
uniform float windTravel;
uniform float windStrength;
uniform float windLevel;
varying vec2 point;
varying float shore;
varying float bottom;
varying float surfaceY;
${sceneLight}
${shadowLight}
${noise}
${waterSwell}
#ifdef RIVER_CURRENT
  varying float currentLane;
  ${riverCurrent}
#endif
vec4 cubic(float t) {
  float t2 = t * t, t3 = t2 * t;
  float u = 1.0 - t;
  return vec4(u*u*u, 4.0 - 6.0*t2 + 3.0*t3, 1.0 + 3.0*t + 3.0*t2 - 3.0*t3, t3) / 6.0;
}

vec4 field(vec2 uv) {
  vec4 coarse = texture2D(wake, uv);
  if (dot(abs(coarse), vec4(1.0)) < 0.0024) return coarse;
  vec2 pixel = uv / wakeTexel - 0.5;
  vec2 cell = floor(pixel);
  vec2 f = fract(pixel);
  vec4 bx = cubic(f.x), bz = cubic(f.y);
  vec2 x = vec2(bx.x + bx.y, bx.z + bx.w);
  vec2 z = vec2(bz.x + bz.y, bz.z + bz.w);
  vec2 sx = cell.x + vec2(-0.5 + bx.y / x.x, 1.5 + bx.w / x.y);
  vec2 sz = cell.y + vec2(-0.5 + bz.y / z.x, 1.5 + bz.w / z.y);
  vec4 a = texture2D(wake, vec2(sx.x, sz.x) * wakeTexel) * x.x
    + texture2D(wake, vec2(sx.y, sz.x) * wakeTexel) * x.y;
  vec4 b = texture2D(wake, vec2(sx.x, sz.y) * wakeTexel) * x.x
    + texture2D(wake, vec2(sx.y, sz.y) * wakeTexel) * x.y;
  return a * z.x + b * z.y;
}

vec4 reflectedMoon(vec2 position, vec2 ripples, vec2 wakeSlope) {
  vec2 center = moonDirection.xz * halfView * 0.58;
  vec2 offset = position - center;
  float reach = length(offset);
  if (reach > 3.45) return vec4(0.0);
  vec2 warped = offset + ripples * 5.4 + wakeSlope * 0.64;
  float radius = mix(0.37, 0.56, moonPhase);
  vec2 disc = warped * vec2(1.0, 1.10 + windStrength * 0.11) / radius;
  float distance = length(disc);
  float edge = clamp(fwidth(distance), 0.012, 0.14);

  vec2 limb = normalize(moonLimb + vec2(0.00001, 0.0));
  float alongLimb = dot(disc, limb);
  float acrossLimb = dot(disc, vec2(-limb.y, limb.x));
  // The terminator is the projection of the illuminated hemisphere onto the disc.
  float terminator = (1.0 - 2.0 * moonPhase) * sqrt(max(0.0, 1.0 - acrossLimb * acrossLimb));
  float phaseMask = smoothstep(-edge, edge, alongLimb - terminator);
  float core = (1.0 - smoothstep(1.0 - edge, 1.0 + edge, distance)) * phaseMask;
  float illuminatedTerrain = smoothstep(0.29, 0.73, patches(disc * 3.8 + 12.0));

  vec2 direction = normalize(moonDirection.xz + vec2(0.00001, -0.00001));
  vec2 alongWater = vec2(dot(warped, direction), dot(warped, vec2(-direction.y, direction.x)));
  float width = 0.31 + windStrength * 0.12 + abs(alongWater.x) * 0.12;
  float cross = alongWater.y / width;
  float streak = exp(-cross * cross - abs(alongWater.x) * 0.94);
  float bend = sin(alongWater.y * 5.7 + alongWater.x * 2.3 + time * 0.62) * 1.1;
  float ridges = 0.5 + 0.5 * sin(alongWater.x * 18.0 + bend + time * 1.95 + ripples.y * 87.0);
  float shimmer = streak * smoothstep(0.61, 0.97, ridges) * smoothstep(0.22, 0.80, distance);
  float halo = 1.0 - smoothstep(0.44, 2.45, distance);
  vec3 ivory = vec3(1.0, 0.87, 0.57);
  vec3 gold = vec3(1.0, 0.62, 0.26);
  vec3 discColor = mix(gold, ivory, illuminatedTerrain);
  float horizon = 1.0 - smoothstep(0.08, 0.44, moonDirection.y);
  discColor *= mix(vec3(1.0), vec3(1.0, 0.91, 0.75), horizon * 0.48);
  vec3 light = discColor * core * 1.37 + ivory * shimmer * 0.10 + gold * halo * 0.031;
  return vec4(light, core * 0.82) * (1.0 - smoothstep(2.65, 3.45, reach));
}

vec3 reflectedStars(vec2 position, vec2 ripples, vec2 wakeSlope) {
  vec2 sky = (position + ripples * 3.2 + wakeSlope * 0.48) * 0.59 + starOffset;
  float pixel = clamp(max(fwidth(sky.x), fwidth(sky.y)) * 0.66, 0.006, 0.028);
  vec2 cell = floor(sky);
  float seed = hash(cell);
  if (seed < 0.67) return vec3(0.0);

  vec2 center = 0.22 + 0.56 * vec2(hash(cell + 17.4), hash(cell + 48.1));
  vec2 delta = fract(sky) - center;
  delta.y /= 1.13 + windStrength * 0.18 + min(0.55, length(wakeSlope) * 1.9);
  float distance = length(delta);
  float magnitude = smoothstep(0.67, 1.0, seed);
  float radius = mix(0.009, 0.019, magnitude);
  float core = 1.0 - smoothstep(radius * 0.25, radius + pixel, distance);
  float halo = 1.0 - smoothstep(radius, radius + 0.030 + pixel, distance);
  float phase = seed * 40.0 + time * (0.9 + magnitude * 1.3);
  float pulse = sin(phase + ripples.x * 31.0);
  float twinkle = 0.61 + 0.39 * pulse * pulse;
  vec3 tint = mix(vec3(0.59, 0.79, 1.0), vec3(0.97, 0.88, 0.73), hash(cell + 63.2) * 0.54);
  return tint * (core * mix(0.085, 0.27, magnitude) + halo * magnitude * 0.027) * twinkle;
}

void main() {
  if (shore <= 0.0) discard;
  vec2 p = point;
  vec2 swell = swellAt(p, time, windStrength).yz;
  vec4 surface = vec4(0.0);
  if (wakeActive > 0.5) {
    vec2 bend = swell * 3.1 + vec2(sin(p.y * 1.3 - time * 1.0), sin(p.x * 1.14 + time * 1.25)) * 0.028;
    surface = field((p + bend - wakeBounds.xy) * wakeBounds.zw) * wakeFade;
  }
  vec2 slope = surface.gb / (1.0 + length(surface.gb) * 0.7);
  p += slope * 0.48 + swell * 2.2;
  float waterColumn = max(0.0, -bottom);
  float depth = smoothstep(0.18, 2.54, waterColumn);
  float dapple = noise(p * 0.23 + vec2(time * 0.018, -time * 0.026));
  float shelf = smoothstep(0.09, 1.13, waterColumn);
  vec3 shallows = mix(vec3(0.16, 0.46, 0.42), vec3(0.032, 0.23, 0.31), shelf);
  vec3 basin = mix(vec3(0.017, 0.079, 0.155), vec3(0.030, 0.16, 0.23), dapple);
  vec3 color = mix(shallows, basin, depth);
  float shelfLight = smoothstep(0.32, 0.72, patches(p * vec2(0.62, 0.82)));
  float shelfBand = smoothstep(0.21, 0.63, waterColumn) * (1.0 - smoothstep(0.82, 1.76, waterColumn));
  color += vec3(0.019, 0.073, 0.088) * shelfBand * shelfLight * (1.0 - cloudCover * 0.6);
  color *= 0.89 + 0.19 * dapple;
  vec2 across = vec2(windDirection.y, -windDirection.x);
  vec2 reflectionCoord = vec2(dot(p, across) * 0.39, (dot(p, windDirection) - windTravel) * 0.72);
  float gloss = smoothstep(0.35, 0.88, noise(reflectionCoord + swell * 3.8));
  float shoreOffset = (shore - 0.074) / 0.096;
  float shoreLight = exp(-shoreOffset * shoreOffset);
  shoreLight *= mix(0.49, 0.91, noise(p * 1.08 + time * 0.05));
  color *= mix(vec3(1.0), vec3(0.73, 0.88, 0.94), cloudCover * 0.69);
  float shadePulse = (noise(reflectionCoord * vec2(0.82, 1.24) + vec2(12.4, 0.0)) - 0.5);
  color *= 1.0 + shadePulse * windLevel * windStrength * 0.10;
  float shine = shoreLight * 0.31 + gloss * windStrength * (0.064 + windLevel * 0.040);
  color = mix(color, vec3(0.50, 0.73, 0.70) * skyReflection, shine);
  #ifdef RIVER_CURRENT
    float drift = riverReflection(currentLane, p.y, time) * smoothstep(0.17, 0.94, shore);
    color += vec3(0.031, 0.069, 0.082) * skyReflection * drift * (1.0 - cloudCover * 0.40);
  #endif
  vec2 towardsSun = normalize(sunDirection.xz + vec2(0.001));
  float crossSun = dot(p, vec2(-towardsSun.y, towardsSun.x));
  float alongSun = dot(p, towardsSun);
  float ribbonGlow = exp(-crossSun * crossSun * 0.087) * smoothstep(-3.4, 7.8, alongSun);
  color += skyReflection * skyGlint * ribbonGlow * (0.53 + 0.47 * dapple);
  vec2 reflection = normalize(vec2(-0.52, -0.85) + sunDirection.xz * 0.36);
  float facing = dot(slope, reflection) * 1.65;
  float bright = smoothstep(0.009, 0.18, facing + surface.r * 0.055);
  float trough = smoothstep(0.010, 0.19, -facing);
  float glimmer = dot(swell, reflection) * 0.62;
  color *= 1.0 + bright * 0.17 - trough * 0.20 + glimmer;
  color += vec3(0.071, 0.087, 0.090) * skyReflection * bright * (0.74 + 0.26 * dapple);
  // A variable shoreline shelf limits visibility of the bed, even in wide, calm water.
  float shelfWidth = mix(1.25, 3.25, noise(point * 0.39 + vec2(6.4, -3.7)));
  float shoreHaze = smoothstep(shelfWidth * 0.40, shelfWidth, shore);
  float depthHaze = smoothstep(0.61, 2.24, waterColumn) * 0.80;
  float haze = 1.0 - (1.0 - shoreHaze) * (1.0 - depthHaze);
  float shallowOpacity = 0.20 + 0.23 * shine + bright * 0.027 + trough * 0.015;
  float opacity = mix(shallowOpacity, 1.0, haze);
  float shade = sunVisibility(vec3(point.x, surfaceY, point.y), vec3(0.0, 1.0, 0.0));
  vec3 surfaceColor = litScene(color * mix(1.0, shade, 0.81));
  float stars = starlight * (1.0 - smoothstep(0.04, 0.52, cloudCover))
    * (1.0 - smoothstep(0.02, 0.18, rainAmount));
  if (stars > 0.01) {
    float openWater = stars * smoothstep(0.19, 0.94, shore);
    surfaceColor += reflectedStars(point, swell, slope) * openWater * (1.0 - moonPower * 0.15);
    if (moonPower * openWater > 0.003) {
      vec4 moon = reflectedMoon(point, swell, slope) * (moonPower * openWater);
      surfaceColor = surfaceColor * (1.0 - moon.a) + moon.rgb;
    }
  }
  gl_FragColor = vec4(surfaceColor, opacity * smoothstep(0.0, 0.039, shore));
  #include <colorspace_fragment>
}
`;

const sceneryVertex = `
#if WIND == 2
  attribute float rainFlex;
#endif
uniform vec2 windDirection;
uniform float windTravel;
uniform float windStrength;
uniform float windLevel;
varying vec2 leafUv;
varying vec3 worldNormal;
varying vec3 world;
varying vec3 tint;
#if WIND == 1
  varying vec3 crownPoint;
#endif
void main() {
  #if WIND == 1
    crownPoint = position;
  #endif
  vec3 n = normal;
  vec4 objectPosition = vec4(position, 1.);
  #if WIND == 2
    objectPosition.z -= rainFlex * 0.19 * uv.y * uv.y;
  #endif
  tint = vec3(1.);
  leafUv = uv;
  vec3 root = modelMatrix[3].xyz;
  #ifdef USE_INSTANCING
    mat3 m = mat3(instanceMatrix);
    n /= vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
    n = m * n;
    objectPosition = instanceMatrix * objectPosition;
    root = (modelMatrix * instanceMatrix[3]).xyz;
  #endif
  #ifdef USE_INSTANCING_COLOR
    tint = instanceColor;
  #endif
  worldNormal = normalize(mat3(modelMatrix) * n);
  world = (modelMatrix * objectPosition).xyz;
  #if WIND
    float phase = dot(root.xz, windDirection) * 0.63 - windTravel * 1.91;
    float pressure = windStrength * (0.85 + (0.19 + windLevel * 0.20) * sin(phase)
      + windLevel * 0.12 * sin(phase * 1.63 + 1.7));
    #if WIND == 1
      float flex = smoothstep(-1.02, 0.78, position.y);
      world.xz += windDirection * pressure * (0.12 + flex * (0.36 + windLevel * 0.07));
    #elif WIND == 2
      float flex = leafUv.y * leafUv.y;
      float curl = (leafUv.x - 0.5) * sin(phase * 2.9 + leafUv.y * 2.6);
      world.xz += windDirection * pressure * 0.72 * flex;
      world.y -= (pressure * (0.18 + curl * (0.26 + windLevel * 0.16)) + rainFlex * 0.32) * flex;
    #elif WIND == 3
      float flex = position.z * position.z;
      world.xz += windDirection * pressure * 0.40 * flex;
    #else
      float flex = smoothstep(-0.76, 0.94, position.y);
      world.xz += windDirection * pressure * 0.18 * flex;
    #endif
  #endif
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

function sceneryMaterial(mode, uniforms) {
  return new ShaderMaterial({
    vertexShader: sceneryVertex,
    side: mode === 'leaves' || mode === 'broad' ? DoubleSide : FrontSide,
    uniforms,
    defines: {
      ROCK: mode === 'rock' || mode === 'outcrop' ? 1 : 0, OUTCROP: mode === 'outcrop' ? 1 : 0, LEAVES: mode === 'leaves' ? 1 : 0,
      BARK: mode === 'bark' ? 1 : 0, BROAD: mode === 'broad' ? 1 : 0,
      WIND: { crown: 1, broad: 2, leaves: 3, bark: 4 }[mode] ?? 0,
    },
    fragmentShader: `
uniform float wetness;
varying vec2 leafUv;
varying vec3 worldNormal;
varying vec3 world;
varying vec3 tint;
#if WIND == 1
  varying vec3 crownPoint;
#endif
${sceneLight}
${shadowLight}
${noise}
#if ROCK
uniform float time, windStrength, wakeActive, wakeFade;
uniform sampler2D wake;
uniform vec4 wakeBounds;
${waterSwell}
${poolCaustics}
#endif
void main() {
  vec3 n = normalize(gl_FrontFacing ? worldNormal : -worldNormal);
  float sunlight = dot(n, normalize(sunDirection));
  float lit = mix(smoothstep(-0.39, 0.94, sunlight), 0.62, cloudCover * 0.57);
  vec3 color = tint * mix(vec3(0.38, 0.58, 0.67), vec3(1.20, 1.12, 0.92), lit);
  #if ROCK
    float mottle = patches(world.xz * 3.1 + world.y * 2.1);
    float moss = smoothstep(0.60, 0.78, mottle + n.y * 0.12)
      * smoothstep(0.0, 0.56, n.y) * smoothstep(0.07, 0.25, world.y);
    color = mix(color * (0.93 + mottle * 0.15), vec3(0.36, 0.51, 0.20) * (0.6 + lit * 0.4), moss * 0.72);
    #if OUTCROP
      float strata = world.y * 11.2 + sin(world.x * 0.96 + world.z * 0.62) * 1.37;
      float cut = smoothstep(0.55, 0.97, sin(strata + mottle * 2.1));
      color *= 1.0 - cut * (0.10 + 0.11 * (1.0 - abs(n.y)));
    #endif
    float submerged = smoothstep(0.08, 2.05, -world.y);
    color = mix(color, color * vec3(0.38, 0.57, 0.61) + vec3(0.009, 0.027, 0.041), submerged * 0.79);
  #elif BROAD
    float t = leafUv.y;
    float u = abs(leafUv.x - 0.5) * 2.0;
    float blade = smoothstep(0.22, 0.26, t);
    float midrib = (1.0 - smoothstep(0.016, 0.061, u)) * (1.0 - smoothstep(0.88, 1.0, t));
    float branch = abs(fract((t - u * (t * 0.38 - 0.16 + u * 0.14)) * 8.0 + 0.5) - 0.5);
    float veins = (1.0 - smoothstep(0.014, 0.080, branch)) * smoothstep(0.26, 0.37, t)
      * (1.0 - smoothstep(0.62, 0.91, t)) * (1.0 - smoothstep(0.75, 0.99, u));
    float satin = pow(max(0.0, dot(n, normalize(vec3(-0.26, 0.96, -0.08)))), 13.0);
    color *= 0.78 + 0.27 * t + 0.11 * (1.0 - u);
    color += vec3(0.19, 0.24, 0.073) * midrib * blade
      + vec3(0.057, 0.084, 0.028) * veins + vec3(0.082, 0.143, 0.079) * satin;
    color *= 0.87 + 0.13 * smoothstep(0.0, 0.21, 1.0 - u);
    color = mix(vec3(0.20, 0.29, 0.071), color, blade);
    if (!gl_FrontFacing) color *= vec3(0.72, 0.83, 0.77);
  #elif LEAVES
    color *= 0.88 + abs(n.y) * 0.14;
  #elif BARK
    color *= 0.87 + 0.20 * noise(world.xz * 21.0 + vec2(world.y * 2.0, 0.0));
  #else
    float lightOnCrown = smoothstep(-0.65, 0.88, crownPoint.y) * (0.32 + 0.68 * lit);
    float patchesOfLeaves = patches(crownPoint.xz * 3.2 + crownPoint.y * vec2(1.7, -2.4));
    color *= mix(vec3(0.52, 0.75, 0.73), vec3(1.15, 1.11, 0.94), lightOnCrown);
    color += vec3(0.080, 0.075, 0.027) * lightOnCrown * smoothstep(0.32, 0.73, patchesOfLeaves);
  #endif
  color *= mix(vec3(1.0), vec3(0.70, 0.84, 0.91), wetness * (0.95 - lit * 0.23));
  float shade = sunVisibility(world, n);
  #if ROCK
    color += causticLight(world, n, shade);
  #endif
  vec3 reflection = vec3(0.0);
  #if ROCK
    float film = wetness * smoothstep(-0.50, 0.07, world.y) * mix(0.58, 1.0, mottle) * (1.0 - moss * 0.76);
    reflection = wetReflection(n, film, mix(0.31, 0.62, mottle), shade);
  #elif BROAD
    reflection = wetReflection(n, wetness * blade * (0.82 + 0.18 * veins), 0.90, shade);
  #elif WIND == 1 || LEAVES
    reflection = wetReflection(n, wetness * 0.67, 0.53, shade);
  #endif
  gl_FragColor = vec4(litScene(color * shade) + reflection, 1.);
  #include <colorspace_fragment>
}
`,
  });
}

function rockShape(large = false, small = false) {
  const geometry = new SphereGeometry(1, small ? 12 : 24, small ? 8 : 16);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const bulge = 1 + 0.095 * Math.cos(x * 3.6 + z * 3.15) * Math.sin(y * 2.9 - z * 2.1);
    const ledge = large ? Math.cos(y * 7.1 + x * 0.77 + z * 0.80) * 0.065 : 0;
    const top = large ? 0.78 + 0.06 * Math.sin(x * 3.0 + z * 4.1) : 1.1;
    p.setXYZ(i, x * (bulge + ledge) + 0.10 * y, Math.min(top, Math.max(-0.66, y * bulge)), z * (bulge + ledge));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function crownShape() {
  const geometry = new SphereGeometry(1, 22, 14);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const lobe = Math.cos(x * 4.4 - z * 3.0) * Math.sin(z * 4.2 + y * 2.7);
    const scallop = Math.sin(x * 8.1 + z * 5.2) * Math.cos(y * 5.2 - z * 4.3);
    const scale = 1 + 0.10 * lobe + 0.016 * scallop;
    p.setXYZ(i, x * scale, y * scale + 0.075 * x, z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function trunkShape() {
  const geometry = new SphereGeometry(1, 12, 10);
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const taper = 1.0 - y * 0.27;
    p.setXYZ(i, p.getX(i) * taper, Math.max(-0.76, y), p.getZ(i) * taper);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function bladeShape() {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 0, 0, -0.24, 0.12, 0.36, 0, 0.21, 0.34, 0.24, 0.12, 0.36,
    -0.21, 0.22, 0.71, 0, 0.32, 0.69, 0.22, 0.22, 0.71, 0.03, 0.34, 1.01,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 5, 2, 5, 6, 2, 6, 3, 4, 7, 5, 5, 7, 6]);
  geometry.computeVertexNormals();
  return geometry;
}

export function broadLeafShape(rows = 22, columns = 32) {
  const positions = [], uv = [], indices = [];

  function surface(rows, across, point) {
    const first = positions.length / 3;
    for (let row = 0; row <= rows; row++) {
      const t = row / rows;
      for (let i = 0; i <= across; i++) {
        point(2 * i / across - 1, t);
        if (row < rows && i < across) {
          const a = first + row * (across + 1) + i;
          const b = a + across + 1;
          indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
  }

  surface(8, 4, (u, t) => {
    positions.push(u * 0.024, 0.52 * t - u * u * 0.015, 0.39 * t ** 1.25);
    uv.push(0.5 + u * 0.015, 0.26 * t);
  });

  surface(rows, columns, (u, t) => {
    const angle = u * Math.PI * 0.499;
    const side = Math.sin(angle);
    const arc = Math.cos(angle);
    const notch = Math.exp(-((side / 0.23) ** 2));
    const lobe = Math.exp(-(((Math.abs(side) - 0.53) / 0.30) ** 2));
    const base = 0.66 - arc * (0.46 + 0.14 * lobe - 0.15 * notch + 0.067 * side);
    const tip = 0.66 + arc * (0.49 + 0.12 * (1 - Math.abs(side)) ** 2);
    const z = base + (tip - base) * t;
    const x = side * 0.54 + 0.074 * (z - 0.36) ** 2;
    const y = 0.43 + 0.23 * Math.sin((z - 0.25) * 2.38) + 0.10 * Math.sin(Math.PI * t) * arc
      - 0.14 * side * side + 0.041 * side * Math.sin(t * Math.PI)
      + Math.sin(t * 15.0 + side * 1.8) * 0.033 * side * side * arc;
    positions.push(x, y, z);
    uv.push(0.5 + side * 0.5, 0.26 + t * 0.74);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function instances(geometry, material, items) {
  const mesh = new InstancedMesh(geometry, material, items.length);
  const transform = new Object3D();
  const color = new Color();
  items.forEach((item, i) => {
    transform.position.set(item.x, item.y, item.z);
    transform.rotation.set(item.pitch ?? 0, item.angle, item.roll ?? 0);
    transform.scale.set(item.sx, item.sy, item.sz);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    mesh.setColorAt(i, color.setHex(item.color));
  });
  return mesh;
}

function scatter(watershed, width, height, landform) {
  const random = randomStream(watershed.seed ^ 820271);
  const rocks = [], crowns = [], trunks = [], broad = [], leaves = [], shade = [];
  const { wide } = watershed;
  const rockColors = [0x8f938b, 0xc1b29d, 0xa7a38e, 0xc4c2ae, 0x7d8c86];
  const bedColors = [0x539a91, 0x7faea6, 0x54918e, 0x8bb2a3];
  const crownColors = [0x569b5a, 0x6cab54, 0x68a362, 0x87b963, 0x529863];
  const bladeColors = [0x5f9c55, 0x75b256, 0x438a5b, 0xaecc64, 0x87b25d, 0x63ad6a];
  const broadColors = [0x287b53, 0x4f9e54, 0x3d8a5d, 0x6fae5b, 0x368d69];
  const pick = colors => colors[Math.floor(random() * colors.length)];
  const ground = landform.groundAt;
  const sample = () => [(random() - 0.5) * width, (random() - 0.5) * height];
  const angle = () => random() * Math.PI * 2;

  const rockRoots = [];
  const rockBudget = Math.min(21, Math.max(9, Math.round(width * height / 39)));
  for (let i = 0; i < rockBudget * 42 && rockRoots.length < rockBudget; i++) {
    const [x, z] = sample();
    const shore = watershed.distance(x, z);
    const submerged = shore > 0.45;
    if (shore < -2.6 || shore > 3.9 || (shore > 1.9 && random() > 0.19)) continue;
    if (rockRoots.some(root => Math.hypot(root.x - x, root.z - z) < 2.6)) continue;

    const base = (submerged ? 0.42 : 0.62) + random() * (submerged ? 0.58 : 0.80);
    rockRoots.push({ x, z });
    const axis = angle();
    const count = 3 + Math.floor(random() * 3);
    for (let j = 0; j < count; j++) {
      const side = j % 2 ? 1 : -1;
      const bearing = axis + (side > 0 ? 0 : Math.PI) + (random() - 0.5) * 1.5;
      const spacing = j === 0 ? 0 : base * (0.86 + j * 0.15);
      const px = x + Math.cos(bearing) * spacing, pz = z + Math.sin(bearing) * spacing;
      const d = watershed.distance(px, pz);
      if (d < -3.4 || d > 4.5) continue;
      const radius = j === 0 ? base : base * (0.25 + random() * 0.46);
      const sx = radius * (0.96 + random() * 0.35);
      const sy = radius * (0.50 + random() * 0.25);
      const sz = radius * (0.67 + random() * 0.21);
      const turn = axis + (random() - 0.5) * 1.6;
      rocks.push({ x: px, z: pz, y: ground(px, pz, d) - radius * 0.07, sx, sy, sz, angle: turn,
        color: pick(d > 0.42 ? bedColors : rockColors) });
      if (j === 0) shade.push({ x: px, z: pz, sx: sx * 1.36, sz: sz * 1.43, angle: turn });
    }
  }

  const groveRoots = [];
  const crownRandom = randomStream(watershed.seed ^ 410427);
  const crownTint = new Color();
  const viewScale = Math.min(1, width / 16);
  const lake = !watershed.river && !watershed.pond;
  const treesBudget = Math.min(17, Math.max(3, Math.round(width * height / (45 - wide * 6))));
  for (let i = 0; i < width * height * 0.94 && groveRoots.length < treesBudget; i++) {
    const x = (random() - 0.5) * (width + (lake ? 2.7 : 0));
    const z = (random() - 0.5) * (height + (lake ? 3.2 : 0));
    const d = watershed.distance(x, z);
    const edge = Math.max(Math.abs(x) / (width * 0.5), Math.abs(z) / (height * 0.5));
    const size = (1.98 + random() * 0.84) * (0.75 + viewScale * 0.25);
    if (d > -size * (lake ? 1.14 : 1.43 - wide * 0.18) || edge < 0.51 - wide * 0.16 || landform.uplift(x, z, d) > 0.88) continue;
    const outside = Math.hypot(Math.max(0, Math.abs(x) - width * 0.5 + 1),
      Math.max(0, Math.abs(z) - height * 0.5 + 1));
    if (lake && outside > size * 1.14) continue;
    if (groveRoots.some(root => Math.hypot(root.x - x, root.z - z) < (root.size + size) * 1.08)) continue;
    groveRoots.push({ x, z, size });
    const y = ground(x, z);
    const tone = pick(crownColors);
    const a = angle();
    const crownY = y + size * (1.12 + random() * 0.21);
    shade.push({ x, z, sx: size * 1.37, sz: size * 1.18, angle: 0.68 });
    trunks.push({ x, z, y: y + size * 0.58, sx: size * 0.17, sy: size * 0.77, sz: size * 0.16,
      angle: a, roll: (random() - 0.5) * 0.13, color: 0xab7655 });
    trunks.push({ x: x + Math.cos(a) * size * 0.15, z: z + Math.sin(a) * size * 0.14, y: y + size * 0.82,
      sx: size * 0.105, sy: size * 0.39, sz: size * 0.10, angle: a, roll: -0.48, color: 0xa37051 });
    crowns.push({ x, y: crownY + size * 0.17, z: z - size * 0.12, sx: size * 0.84,
      sy: size * 0.63, sz: size * 0.79, angle: a, color: tone });
    for (let j = 0; j < 4; j++) {
      const b = a + j * Math.PI * 0.5 + random() * 0.27;
      const r = size * (0.46 + random() * 0.18);
      const lobe = size * (0.50 + random() * 0.14);
      crowns.push({ x: x + Math.cos(b) * r, y: crownY + (random() - 0.5) * size * 0.26,
        z: z + Math.sin(b) * r, sx: lobe, sy: lobe * 0.82, sz: lobe * 0.96, angle: b,
        color: crownTint.setHex(tone).multiplyScalar(0.75 + crownRandom() * 0.26).getHex() });
    }
    for (let j = 0; j < 6; j++) {
      const b = a + j * Math.PI / 3 + crownRandom() * 0.37;
      const upper = j % 2 === 0;
      const r = size * ((upper ? 0.35 : 0.72) + crownRandom() * 0.15);
      const lobe = size * (0.28 + crownRandom() * 0.10);
      crowns.push({ x: x + Math.cos(b) * r, y: crownY + size * (upper ? 0.48 : 0.22),
        z: z + Math.sin(b) * r, sx: lobe, sy: lobe * 0.69, sz: lobe * 0.86, angle: b,
        color: crownTint.setHex(tone).multiplyScalar((upper ? 1.05 : 0.87) + crownRandom() * 0.18).getHex() });
    }
  }

  const plantRoots = [];
  for (let i = 0; i < width * height * 1.1 && plantRoots.length < 24; i++) {
    const [x, z] = sample();
    const d = watershed.distance(x, z);
    if (d > -0.78 || d < -4.6 - wide * 1.6 || Math.abs(x) > width * 0.48 || Math.abs(z) > height * 0.48) continue;
    if (landform.uplift(x, z, d) > 0.79) continue;
    if (plantRoots.some(root => Math.hypot(root.x - x, root.z - z) < 3.1)) continue;
    if (groveRoots.some(root => Math.hypot(root.x - x, root.z - z) < root.size * 1.09)) continue;
    plantRoots.push({ x, z });
    const start = angle();
    const size = 0.98 + random() * 1.02;
    const y = ground(x, z);
    shade.push({ x, z, sx: size * 0.95, sz: size * 0.82, angle: start });
    const count = 4 + Math.floor(random() * 2);
    for (let j = 0; j < count; j++) {
      const a = start + j * (Math.PI * 2 / count) + (random() - 0.5) * 0.43;
      const l = size * (j === 0 ? 1.42 : 0.75 + random() * 0.62);
      broad.push({ x: x + Math.sin(a) * 0.11, y: y - 0.025, z: z + Math.cos(a) * 0.11,
        sx: l * (0.94 + random() * 0.39), sy: l * (0.59 + random() * 0.43), sz: l,
        angle: a, pitch: (random() - 0.52) * 0.47, roll: (random() - 0.5) * 0.25, color: pick(broadColors) });
    }
  }

  const undergrowth = [];
  const patchBudget = Math.min(29, Math.max(8, Math.round(width * height / (35 - wide * 11))));
  const shrubs = [0x417d56, 0x55894d, 0x64984f, 0x4c8e5e];
  for (let i = 0; i < patchBudget; i++) {
    let best = null, bestScore = -Infinity;
    for (let attempt = 0; attempt < 34; attempt++) {
      const [x, z] = sample();
      const shore = watershed.distance(x, z);
      if (shore > -0.84 || Math.abs(x) > width * 0.49 || Math.abs(z) > height * 0.49) continue;
      if (landform.uplift(x, z, shore) > 0.63) continue;
      if (groveRoots.some(root => Math.hypot(root.x - x, root.z - z) < root.size * 0.51)) continue;
      if (rockRoots.some(root => Math.hypot(root.x - x, root.z - z) < 0.79)) continue;
      const gap = undergrowth.reduce((min, patch) => Math.min(min, Math.hypot(patch.x - x, patch.z - z)), 5.6);
      if (gap < 2.18) continue;
      const leafGap = plantRoots.reduce((min, root) => Math.min(min, Math.hypot(root.x - x, root.z - z)), 3.7);
      const score = gap * 0.76 + leafGap * 0.27 + random() * 1.41;
      if (score > bestScore) { best = { x, z, shore }; bestScore = score; }
    }
    if (!best) break;
    undergrowth.push(best);
    const { x, z, shore } = best;
    const spread = 0.76 + random() * (0.54 + wide * 0.41);
    const direction = angle();
    const mound = i % 3 !== 2;
    if (mound) {
      const color = pick(shrubs);
      const lobeCount = 3 + Math.floor(random() * 2);
      for (let j = 0; j < lobeCount; j++) {
        const theta = direction + j * 2.399;
        const offset = j === 0 ? 0 : spread * (0.50 + random() * 0.32);
        const px = x + Math.cos(theta) * offset, pz = z + Math.sin(theta) * offset;
        const bank = watershed.distance(px, pz);
        if (bank > -0.42) continue;
        const size = spread * (j === 0 ? 0.88 : 0.46 + random() * 0.26);
        crowns.push({ x: px, z: pz, y: ground(px, pz, bank) + size * 0.25,
          sx: size * 1.15, sy: size * 0.55, sz: size * 0.90,
          angle: theta, color: crownTint.setHex(color).multiplyScalar(0.87 + random() * 0.21).getHex() });
      }
      shade.push({ x, z, sx: spread * 1.57, sz: spread * 1.27, angle: direction });
    }

    const color = pick(bladeColors);
    const leafCount = 9 + Math.floor(random() * 5);
    for (let j = 0; j < leafCount; j++) {
      const theta = direction + j * 2.399 + random() * 0.34;
      const radius = spread * (mound ? 0.76 + random() * 0.76 : Math.sqrt(random()) * 1.14);
      const px = x + Math.cos(theta) * radius, pz = z + Math.sin(theta) * radius * 0.74;
      const bank = watershed.distance(px, pz);
      if (bank > -0.28 || bank < shore - 2.4) continue;
      const size = 0.31 + random() * 0.48;
      leaves.push({ x: px, z: pz, y: ground(px, pz, bank) - 0.013, sx: size * (0.78 + random() * 0.30),
        sy: size, sz: size * (0.90 + random() * 0.32), angle: Math.PI * 0.5 - theta,
        pitch: (random() - 0.5) * 0.17, roll: (random() - 0.5) * 0.37,
        color: j % 4 === 0 ? pick(bladeColors) : color });
    }
  }

  return { rocks, crowns, trunks, broad, leaves, shade };
}

function shadows(groundAt, shadows, uniforms) {
  const points = [];
  const weights = [];
  for (const shadow of shadows) {
    const { x, z, sx, sz, angle } = shadow;
    const c = Math.cos(angle), s = Math.sin(angle);
    const vertex = (radius, a, weight) => {
      const u = Math.cos(a) * sx * radius;
      const v = Math.sin(a) * sz * radius;
      const px = x + u * c - v * s;
      const pz = z + u * s + v * c;
      points.push(px, groundAt(px, pz) + 0.027, pz);
      weights.push(weight);
    };
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const a = i * Math.PI * 2 / steps;
      const b = (i + 1) * Math.PI * 2 / steps;
      vertex(0, a, 1); vertex(0.62, b, 0.73); vertex(0.62, a, 0.73);
      vertex(0.62, a, 0.73); vertex(0.62, b, 0.73); vertex(1, a, 0);
      vertex(1, a, 0); vertex(0.62, b, 0.73); vertex(1, b, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('weight', new Float32BufferAttribute(weights, 1));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: `
attribute float weight;
varying float occlusion;
void main() {
  occlusion = weight;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}
`,
    fragmentShader: `
uniform float cloudCover;
varying float occlusion;
void main() {
  gl_FragColor = vec4(0.024, 0.092, 0.096, occlusion * mix(0.28, 0.34, cloudCover));
  #include <colorspace_fragment>
}
`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 1;
  return mesh;
}

export function makeTerrain(watershed, width, height, clock, weather, wake) {
  const terrain = new Group();
  const landform = makeLandform(watershed, width, height);
  const spanX = width + 5;
  const spanZ = height + 6;
  const uniforms = { ...weather, ...wake, time: clock, halfView: { value: new Vector2(width * 0.5, height * 0.5) } };

  terrain.add(castSunShadow(new Mesh(groundGeometry(watershed, spanX, spanZ, false, landform), new ShaderMaterial({
    uniforms, vertexShader: groundVertex, fragmentShader: groundFragment,
  }))));

  const starSeed = randomStream(watershed.seed ^ 709981);
  const starOffset = new Vector2(starSeed() * 128, starSeed() * 128);
  const water = new Mesh(groundGeometry(watershed, spanX, spanZ, true), new ShaderMaterial({
    uniforms: { ...uniforms, starOffset: { value: starOffset } }, defines: { SURFACE_WAKE: 1, RIVER_CURRENT: watershed.river },
    vertexShader: groundVertex, fragmentShader: waterFragment,
    transparent: true, depthWrite: false,
  }));
  water.renderOrder = 2;
  terrain.add(water);

  const details = scatter(watershed, width + 2, height + 2, landform);
  if (landform.blocks.length) {
    const cliffs = instances(rockShape(true), sceneryMaterial('outcrop', uniforms), landform.blocks);
    cliffs.name = 'rock-outcrops';
    terrain.add(castSunShadow(cliffs));
  }
  terrain.name = 'terrain';
  const broadLeaves = castSunShadow(instances(broadLeafShape(17, 24), sceneryMaterial('broad', uniforms), details.broad));
  const pebbles = [], rocks = [];
  for (const rock of details.rocks) (rock.sx < 0.44 ? pebbles : rocks).push(rock);
  const rockMaterial = sceneryMaterial('rock', uniforms);
  if (pebbles.length) terrain.add(castSunShadow(instances(rockShape(false, true), rockMaterial, pebbles)));
  if (rocks.length) terrain.add(castSunShadow(instances(rockShape(), rockMaterial, rocks)));
  terrain.add(
    makeAquaticPlants(watershed, width, height, landform.groundAt, uniforms),
    shadows(landform.groundAt, details.shade, uniforms),
    castSunShadow(instances(crownShape(), sceneryMaterial('crown', uniforms), details.crowns)),
    castSunShadow(instances(trunkShape(), sceneryMaterial('bark', uniforms), details.trunks)),
    broadLeaves,
    instances(bladeShape(), sceneryMaterial('leaves', uniforms), details.leaves),
  );
  return { terrain, broadLeaves, groundAt: landform.groundAt };
}
