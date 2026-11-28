import { Vector2, Vector3 } from 'three';
import { makeSolarLocation, solarPosition } from '../../../solar';
import { moonLightAt } from './moon';

const profiles = {
  dawn:   { tint: [1.24, 0.86, 0.91], fill: [0.032, 0.014, 0.045], sky: [1.07, 0.76, 0.87], sun: [-0.86, 0.41, -0.29], exposure: 0.67, saturation: 0.95, vignette: 0.21, glint: 0.060 },
  day:    { tint: [1, 1, 1],          fill: [0, 0, 0],             sky: [1, 1, 1],          sun: [-0.48, 0.76, -0.42], exposure: 0.84, saturation: 1.02, vignette: 0.17, glint: 0.0 },
  sunset: { tint: [1.45, 0.86, 0.59], fill: [0.052, 0.014, 0.041], sky: [1.20, 0.72, 0.50], sun: [0.91, 0.34, -0.24], exposure: 0.72, saturation: 1.04, vignette: 0.24, glint: 0.126 },
  dusk:   { tint: [0.69, 0.75, 1.20], fill: [0.022, 0.015, 0.059], sky: [0.70, 0.79, 1.25], sun: [0.75, 0.39, -0.53], exposure: 0.58, saturation: 0.92, vignette: 0.27, glint: 0.039 },
  night:  { tint: [0.37, 0.53, 0.83], fill: [0.012, 0.017, 0.036], sky: [0.67, 0.82, 1.13], sun: [-0.23, 0.71, 0.65], exposure: 0.44, saturation: 0.84, vignette: 0.35, glint: 0 },
};

function smooth(min, max, value) {
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, t) => a + (b - a) * t;
const mixVector = (a, b, t) => a.map((x, i) => mix(x, b[i], t));

function blendLight(a, b, t) {
  return {
    tint: mixVector(a.tint, b.tint, t),
    fill: mixVector(a.fill, b.fill, t),
    sky: mixVector(a.sky, b.sky, t),
    exposure: mix(a.exposure, b.exposure, t),
    saturation: mix(a.saturation, b.saturation, t),
    vignette: mix(a.vignette, b.vignette, t),
    glint: mix(a.glint, b.glint, t),
  };
}

export function lightAt(now, minutes, location) {
  const instant = minutes === null ? now : location.previewAt(now, minutes);
  const { sun, altitude } = solarPosition(instant, location.latitude, location.longitude);
  const twilight = blendLight(profiles.night, profiles.dusk, smooth(-12, -4, altitude));
  const gold = blendLight(profiles.sunset, profiles.dawn, smooth(-0.18, 0.18, sun[0]));
  const horizon = blendLight(twilight, gold, smooth(-6, 1.5, altitude));
  return {
    ...blendLight(horizon, profiles.day, smooth(1, 17, altitude)),
    sun: mixVector(profiles.night.sun, sun, smooth(-9, 0, altitude)),
    sunPower: smooth(0, 13, altitude),
    starlight: 1 - smooth(-16, -7, altitude),
  };
}

export const sceneLight = /* glsl */`
  uniform vec3 sceneTint;
  uniform vec3 sceneFill;
  uniform vec3 sunDirection;
  uniform vec3 skyReflection;
  uniform float cloudCover;
  uniform float skyGlint;
  uniform float sunPower;

  vec3 wetReflection(vec3 normal, float moisture, float gloss, float visibility) {
    vec3 view = vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z);
    vec3 sun = normalize(sunDirection);
    float facing = smoothstep(0.0, 0.32, dot(normal, sun));
    float alignment = max(0.0, dot(normal, normalize(sun + view)));
    float focus = mix(46.0, 142.0, gloss);
    // Soften subpixel highlights as wind moves the surface.
    float footprint = 1.0 + fwidth(alignment) * focus;
    float highlight = pow(alignment, focus / footprint) / sqrt(footprint);
    vec3 sunlight = mix(vec3(1.0, 0.93, 0.81), skyReflection, 0.58);
    vec3 direct = sunlight * highlight * facing * sunPower * visibility * mix(0.66, 1.28, gloss);

    vec3 reflected = reflect(-view, normal);
    float skyFacing = smoothstep(0.03, 0.50, reflected.y);
    vec3 skyCenter = normalize(vec3(-0.23, 0.93, 0.27));
    float skyHighlight = pow(max(0.0, dot(reflected, skyCenter)), mix(9.0, 31.0, gloss));
    float fresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(normal, view), 0.0, 1.0), 5.0);
    vec3 sky = skyReflection * skyFacing * (skyHighlight * mix(0.12, 0.31, gloss) + fresnel * 0.32);
    sky *= 0.12 + 0.88 * clamp(sunPower + cloudCover * 0.72, 0.0, 1.0);
    return moisture * (direct + sky);
  }

  vec3 litScene(vec3 color) {
    float luminance = clamp(dot(color, vec3(0.21, 0.71, 0.08)), 0.0, 1.0);
    return color * sceneTint + sceneFill * (0.29 + 0.71 * sqrt(luminance));
  }
`;

export function makeLighting(initial, postfx) {
  let fixed = Object.hasOwn(profiles, initial) ? profiles[initial] : null;
  const profile = fixed ?? profiles.day;
  let sampled = profile, lunar, lastSecond = NaN, lastMinutes = null, lastDay = null;
  let location = makeSolarLocation();
  const uniforms = {
    sceneTint: { value: new Vector3(...profile.tint) },
    sceneFill: { value: new Vector3(...profile.fill) },
    sunDirection: { value: new Vector3(...profile.sun) },
    skyReflection: { value: new Vector3(...profile.sky) },
    skyGlint: { value: profile.glint },
    sunPower: { value: 0 },
    starlight: { value: Number(profile === profiles.night) },
    moonDirection: { value: new Vector3(0, 1, 0) },
    moonLimb: { value: new Vector2(1, 0) },
    moonPhase: { value: 0 },
    moonPower: { value: 0 },
    moonVisibility: { value: 0 },
  };
  const lighting = {
    uniforms, update,
    clockAt(now) { return location.clockAt(now); },
    setLocation(coordinates) {
      location = makeSolarLocation(coordinates);
      lastSecond = NaN;
    },
    useClock() { if (fixed) { fixed = null; lastSecond = NaN; } },
  };
  const grade = postfx.compositeMat.uniforms;
  const target = new Vector3();

  function easeVector(value, x, y, z, weight) {
    value.lerp(target.set(x, y, z), weight);
  }

  function update(dt, cover, now, immediate = false, minutes = null, day = null) {
    const second = Math.floor(now / 1000);
    if (second !== lastSecond || minutes !== lastMinutes || day !== lastDay) {
      lastSecond = second;
      lastMinutes = minutes;
      lastDay = day;
      const instant = location.previewAt(now, minutes, day);
      sampled = fixed ?? lightAt(instant, null, location);
      lunar = (sampled.starlight ?? Number(sampled === profiles.night)) > 0
        ? moonLightAt(instant, location.latitude, location.longitude) : null;
    }
    const p = sampled;
    const weight = immediate ? 1 : 1 - Math.exp(-dt * 3.25);
    const stars = p.starlight ?? Number(p === profiles.night);
    const moonPower = lunar?.power ?? 0;
    const moonlight = moonPower * stars * (1 - smooth(0.04, 0.76, cover));
    easeVector(uniforms.sceneTint.value, p.tint[0] * (1 - cover * 0.14) + moonlight * 0.15,
      p.tint[1] * (1 - cover * 0.07) + moonlight * 0.10, p.tint[2] * (1 + cover * 0.02) + moonlight * 0.02, weight);
    easeVector(uniforms.sceneFill.value, p.fill[0] + cover * 0.008 + moonlight * 0.027,
      p.fill[1] + cover * 0.016 + moonlight * 0.021, p.fill[2] + cover * 0.026 + moonlight * 0.008, weight);
    easeVector(uniforms.skyReflection.value, p.sky[0] * (1 - cover * 0.13) + moonlight * 0.34,
      p.sky[1] * (1 - cover * 0.04) + moonlight * 0.14, p.sky[2] * (1 + cover * 0.14) - moonlight * 0.19, weight);
    const direction = lunar && moonlight > 0.001 ? mixVector(p.sun, lunar.direction, moonlight * 0.72) : p.sun;
    easeVector(uniforms.sunDirection.value, ...direction, weight);
    const sunStrength = p.sunPower ?? Math.max(0, Math.min(1, (p.exposure - 0.49) / 0.26));
    const shadowLight = sunStrength * (1 - cover * 0.77);
    uniforms.sunPower.value += (shadowLight - uniforms.sunPower.value) * weight;
    uniforms.starlight.value += (stars - uniforms.starlight.value) * weight;
    const visibility = lunar?.visibility ?? 0;
    const moonWeight = uniforms.moonVisibility.value < 0.001 ? 1 : weight;
    if (lunar && visibility > 0) {
      easeVector(uniforms.moonDirection.value, ...lunar.direction, moonWeight);
      const limb = uniforms.moonLimb.value;
      limb.x += (lunar.limb[0] - limb.x) * moonWeight;
      limb.y += (lunar.limb[1] - limb.y) * moonWeight;
      uniforms.moonPhase.value += (lunar.fraction - uniforms.moonPhase.value) * moonWeight;
    }
    uniforms.moonPower.value += (moonPower - uniforms.moonPower.value) * weight;
    uniforms.moonVisibility.value += (visibility - uniforms.moonVisibility.value) * weight;
    uniforms.skyGlint.value += (p.glint * (1 - cover * 0.78) - uniforms.skyGlint.value) * weight;
    grade.uExposure.value += (p.exposure * (1 - cover * 0.19) + moonlight * 0.032 - grade.uExposure.value) * weight;
    grade.uSaturation.value += (p.saturation - cover * 0.14 - grade.uSaturation.value) * weight;
    grade.uVignette.value += (p.vignette - grade.uVignette.value) * weight;
  }
  return lighting;
}
