import { Vector2 } from 'three';
import { randomStream } from './watershed';

const PERIOD = 45 * 60 * 1000;
const FRONT = 8 * 60 * 1000;
const COVER = { clear: 0, cloudy: 0.88, rain: 1 };
const WINDS = { breeze: 0.48, storm: 1.46 };
const mix = (a, b, t) => a + (b - a) * t;

function front(slot) {
  const random = randomStream(Math.imul(slot, 1597334677) ^ 701773);
  const roll = random();
  const mode = roll < 0.23 ? 'rain' : roll < 0.57 ? 'cloudy' : 'clear';
  const storm = Number(random() < (mode === 'rain' ? 0.58 : mode === 'cloudy' ? 0.19 : 0.07));
  const wind = (storm ? WINDS.storm : WINDS.breeze) * (0.89 + random() * 0.22);
  return { mode, wind, storm };
}

export function weatherAt(now) {
  const slot = Math.floor(now / PERIOD);
  const previous = front(slot - 1), next = front(slot);
  const t = Math.min(1, (now - slot * PERIOD) / FRONT);
  const eased = t * t * (3 - 2 * t);
  return {
    cover: mix(COVER[previous.mode], COVER[next.mode], eased),
    rain: mix(Number(previous.mode === 'rain'), Number(next.mode === 'rain'), eased),
    wind: mix(previous.wind, next.wind, eased),
    storm: mix(previous.storm, next.storm, eased)
  };
}

export function makeWeather(seed, options, now) {
  const random = randomStream(seed ^ 534911);
  const phase = random() * Math.PI * 2;
  const direction = new Vector2(1, 0.4).normalize();
  let fixed = Object.hasOwn(COVER, options.weather) ? options.weather
    : options.rain === undefined ? null : options.rain ? 'rain' : 'clear';

  let forcedWind = Object.hasOwn(WINDS, options.wind) ? options.wind
    : options.wind === true ? 'storm' : null;
  let calmPreview = options.wind === false;

  function conditions(at) {
    const value = weatherAt(at);
    if (fixed) {
      value.cover = COVER[fixed];
      value.rain = Number(fixed === 'rain');
    }
    if (calmPreview || forcedWind) {
      value.wind = forcedWind ? WINDS[forcedWind] : 0;
      value.storm = Number(forcedWind === 'storm');
    }
    return value;
  }

  let expected = conditions(now);
  let nextSample = Math.floor(now / 1000);
  let time = 0;
  const uniforms = {
    windDirection: { value: direction },
    windStrength: { value: expected.wind * 0.79 },
    windLevel: { value: expected.storm },
    windTravel: { value: 0 },
    rainAmount: { value: expected.rain },
    cloudCover: { value: expected.cover },
    wetness: { value: expected.rain * 0.77 },
  };
  const weather = {
    get rain() { return expected.rain > 0.055; },
    get mode() { return fixed ?? 'auto'; },
    get windMode() { return forcedWind ?? 'auto'; },
    setWindMode(mode) {
      forcedWind = Object.hasOwn(WINDS, mode) ? mode : null;
      calmPreview = false;
      nextSample = NaN;
    },
    setMode(mode) {
      fixed = Object.hasOwn(COVER, mode) ? mode : null;
      nextSample = NaN;
    },
    uniforms, wind: { x: direction.x * uniforms.windStrength.value, z: direction.y * uniforms.windStrength.value },
    update,
  };

  function update(dt, now) {
    time += dt;
    const second = Math.floor(now / 1000);
    if (nextSample !== second) {
      nextSample = second;
      expected = conditions(now);
    }
    const { windStrength, windLevel, windTravel, rainAmount, wetness, cloudCover } = uniforms;
    windLevel.value = mix(windLevel.value, expected.storm, 1 - Math.exp(-dt * 2.35));
    const storm = windLevel.value;
    const surge = (0.5 + 0.5 * Math.sin(time * 1.09 + phase)) ** 2.5;
    const gust = mix(0.86, 0.74, storm) + Math.sin(time * 0.59 + phase) * 0.15
      + storm * (surge * 0.79 + Math.sin(time * 2.4 + phase * 0.83) * 0.10);
    windStrength.value = mix(windStrength.value, expected.wind * gust, 1 - Math.exp(-dt * (3.25 + storm * 1.55)));
    windTravel.value += windStrength.value * dt;
    weather.wind.x = direction.x * windStrength.value;
    weather.wind.z = direction.y * windStrength.value;
    cloudCover.value = mix(cloudCover.value, expected.cover, 1 - Math.exp(-dt * 2.9));
    rainAmount.value = mix(rainAmount.value, expected.rain, 1 - Math.exp(-dt * 3.8));
    wetness.value = mix(wetness.value, rainAmount.value, 1 - Math.exp(-dt * (weather.rain ? 0.55 : 0.096)));
  }
  return weather;
}
