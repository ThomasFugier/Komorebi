import { Vector3 } from 'three';

const profiles = {
  dawn:   { tint: [1.24, 0.86, 0.91], fill: [0.032, 0.014, 0.045], sky: [1.07, 0.76, 0.87], sun: [-0.86, 0.41, -0.29], exposure: 0.67, saturation: 0.95, vignette: 0.21, glint: 0.060 },
  day:    { tint: [1, 1, 1],          fill: [0, 0, 0],             sky: [1, 1, 1],          sun: [-0.48, 0.76, -0.42], exposure: 0.84, saturation: 1.02, vignette: 0.17, glint: 0.0 },
  sunset: { tint: [1.45, 0.86, 0.59], fill: [0.052, 0.014, 0.041], sky: [1.20, 0.72, 0.50], sun: [0.91, 0.34, -0.24], exposure: 0.72, saturation: 1.04, vignette: 0.24, glint: 0.126 },
  dusk:   { tint: [0.69, 0.75, 1.20], fill: [0.022, 0.015, 0.059], sky: [0.70, 0.79, 1.25], sun: [0.75, 0.39, -0.53], exposure: 0.58, saturation: 0.92, vignette: 0.27, glint: 0.039 },
  night:  { tint: [0.32, 0.52, 0.91], fill: [0.008, 0.014, 0.045], sky: [0.54, 0.82, 1.34], sun: [-0.23, 0.71, 0.65], exposure: 0.44, saturation: 0.84, vignette: 0.35, glint: 0.053 },
};

const dayCycle = [
  [0, 'night'], [4.9, 'night'], [6.35, 'dawn'], [8.5, 'day'],
  [15.6, 'day'], [18.1, 'sunset'], [19.55, 'dusk'], [21.15, 'night'], [24, 'night'],
];

function solarAt(hour) {
  const clamp = t => Math.max(0, Math.min(1, t));
  const smooth = t => { const s = clamp(t); return s * s * (3 - 2 * s); };
  const path = Math.PI * clamp((hour - 5.75) / 13.05);
  const arc = Math.sin(path);
  const sunPower = smooth((hour - 5.05) / 1.7) * (1 - smooth((hour - 18.25) / 1.55));
  const daylight = [-Math.cos(path) * 0.95, 0.23 + arc * 0.77, -0.30 - arc * 0.24];
  const sun = profiles.night.sun.map((value, i) => value + (daylight[i] - value) * sunPower);
  return { sun, sunPower };
}

export function lightAt(now, minutes = null) {
  const date = new Date(now);
  const hour = minutes === null ? date.getHours() + (date.getMinutes() + date.getSeconds() / 60) / 60 : minutes / 60;
  const next = dayCycle.findIndex(([at]) => at > hour);
  const [start, from] = dayCycle[next - 1];
  const [end, to] = dayCycle[next];
  const solar = solarAt(hour);
  if (from === to) return { ...profiles[from], ...solar };
  const t = (hour - start) / (end - start);
  const blend = t * t * (3 - 2 * t);
  const a = profiles[from], b = profiles[to];
  const mix = (x, y) => x + (y - x) * blend;
  return {
    tint: a.tint.map((x, i) => mix(x, b.tint[i])),
    fill: a.fill.map((x, i) => mix(x, b.fill[i])),
    sky: a.sky.map((x, i) => mix(x, b.sky[i])),
    ...solar,
    exposure: mix(a.exposure, b.exposure), saturation: mix(a.saturation, b.saturation),
    vignette: mix(a.vignette, b.vignette), glint: mix(a.glint, b.glint),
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

  float wetSheen(vec3 normal, vec3 view, float moisture, float gloss) {
    vec3 sun = normalize(sunDirection);
    float facing = smoothstep(0.0, 0.63, dot(normal, sun));
    float reflection = pow(max(0.0, dot(normal, normalize(sun + view))), mix(11.0, 46.0, gloss));
    float strength = moisture * (0.27 + 0.73 * sunPower);
    return reflection * strength * (0.38 + 0.62 * facing);
  }

  vec3 litScene(vec3 color) {
    float luminance = clamp(dot(color, vec3(0.21, 0.71, 0.08)), 0.0, 1.0);
    return color * sceneTint + sceneFill * (0.29 + 0.71 * sqrt(luminance));
  }
`;

export function makeLighting(initial, postfx) {
  let fixed = Object.hasOwn(profiles, initial) ? profiles[initial] : null;
  const profile = fixed ?? profiles.day;
  let sampled = profile, lastSecond = NaN, lastMinutes = null;
  const uniforms = {
    sceneTint: { value: new Vector3(...profile.tint) },
    sceneFill: { value: new Vector3(...profile.fill) },
    sunDirection: { value: new Vector3(...profile.sun) },
    skyReflection: { value: new Vector3(...profile.sky) },
    skyGlint: { value: profile.glint },
    sunPower: { value: 0 },
  };
  const lighting = { uniforms, update, useClock() { if (fixed) { fixed = null; lastSecond = NaN; } } };
  const grade = postfx.compositeMat.uniforms;
  const target = new Vector3();

  function easeVector(value, x, y, z, weight) {
    value.lerp(target.set(x, y, z), weight);
  }

  function update(dt, cover, now, immediate = false, minutes = null) {
    const second = Math.floor(now / 1000);
    if (!fixed && (second !== lastSecond || minutes !== lastMinutes)) {
      lastSecond = second;
      lastMinutes = minutes;
      sampled = lightAt(now, minutes);
    }
    const p = sampled;
    const weight = immediate ? 1 : 1 - Math.exp(-dt * 3.25);
    easeVector(uniforms.sceneTint.value, p.tint[0] * (1 - cover * 0.14),
      p.tint[1] * (1 - cover * 0.07), p.tint[2] * (1 + cover * 0.02), weight);
    easeVector(uniforms.sceneFill.value, p.fill[0] + cover * 0.008, p.fill[1] + cover * 0.016,
      p.fill[2] + cover * 0.026, weight);
    easeVector(uniforms.skyReflection.value, p.sky[0] * (1 - cover * 0.13),
      p.sky[1] * (1 - cover * 0.04), p.sky[2] * (1 + cover * 0.14), weight);
    easeVector(uniforms.sunDirection.value, ...p.sun, weight);
    const sunStrength = p.sunPower ?? Math.max(0, Math.min(1, (p.exposure - 0.49) / 0.26));
    const shadowLight = sunStrength * (1 - cover * 0.77);
    uniforms.sunPower.value += (shadowLight - uniforms.sunPower.value) * weight;
    uniforms.skyGlint.value += (p.glint * (1 - cover * 0.78) - uniforms.skyGlint.value) * weight;
    grade.uExposure.value += (p.exposure * (1 - cover * 0.19) - grade.uExposure.value) * weight;
    grade.uSaturation.value += (p.saturation - cover * 0.14 - grade.uSaturation.value) * weight;
    grade.uVignette.value += (p.vignette - grade.uVignette.value) * weight;
  }
  return lighting;
}
