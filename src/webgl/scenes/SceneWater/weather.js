import { Vector2 } from 'three';
import { randomStream } from './watershed';

const PERIOD = 45 * 60 * 1000;
const FRONT = 8 * 60 * 1000;
const COVER = { clear: 0, cloudy: 0.88, rain: 1 };
const mix = (a, b, t) => a + (b - a) * t;

function front(slot) {
  const random = randomStream(Math.imul(slot, 1597334677) ^ 701773);
  const roll = random();
  const mode = roll < 0.23 ? 'rain' : roll < 0.57 ? 'cloudy' : 'clear';
  const wind = random() ** 1.8 * (mode === 'rain' ? 0.98 : 0.77) + 0.024;
  return { mode, wind };
}

export function weatherAt(now) {
  const slot = Math.floor(now / PERIOD);
  const previous = front(slot - 1), next = front(slot);
  const t = Math.min(1, (now - slot * PERIOD) / FRONT);
  const eased = t * t * (3 - 2 * t);
  return {
    cover: mix(COVER[previous.mode], COVER[next.mode], eased),
    rain: mix(Number(previous.mode === 'rain'), Number(next.mode === 'rain'), eased),
    wind: mix(previous.wind, next.wind, eased)
  };
}

export function makeWeather(seed, options, now) {
  const random = randomStream(seed ^ 534911);
  const phase = random() * Math.PI * 2;
  const direction = new Vector2(1, 0.4).normalize();
  let fixed = Object.hasOwn(COVER, options.weather) ? options.weather
    : options.rain === undefined ? null : options.rain ? 'rain' : 'clear';

  function conditions(at) {
    const value = weatherAt(at);
    if (fixed) {
      value.cover = COVER[fixed];
      value.rain = Number(fixed === 'rain');
    }
    if (options.wind !== undefined) value.wind = options.wind ? 0.78 : 0;
    return value;
  }

  let expected = conditions(now);
  let nextSample = Math.floor(now / 1000);
  let time = 0;
  const uniforms = {
    windDirection: { value: direction },
    windStrength: { value: expected.wind * 0.72 },
    windTravel: { value: 0 },
    rainAmount: { value: expected.rain },
    cloudCover: { value: expected.cover },
    wetness: { value: expected.rain * 0.77 },
  };
  const weather = {
    get rain() { return expected.rain > 0.055; },
    get mode() { return fixed ?? 'auto'; },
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
    const { windStrength, windTravel, rainAmount, wetness, cloudCover } = uniforms;
    const gust = 0.72 + Math.sin(time * 0.58 + phase) * 0.23
      + Math.sin(time * 1.33 + 1.1 + phase * 0.6) * 0.15
      + Math.sin(time * 2.14 + phase * 1.4) * 0.06;
    windStrength.value = mix(windStrength.value, expected.wind * gust, 1 - Math.exp(-dt * 2.9));
    windTravel.value += windStrength.value * dt;
    weather.wind.x = direction.x * windStrength.value;
    weather.wind.z = direction.y * windStrength.value;
    cloudCover.value = mix(cloudCover.value, expected.cover, 1 - Math.exp(-dt * 2.9));
    rainAmount.value = mix(rainAmount.value, expected.rain, 1 - Math.exp(-dt * 3.8));
    wetness.value = mix(wetness.value, rainAmount.value, 1 - Math.exp(-dt * (weather.rain ? 0.55 : 0.096)));
  }
  return weather;
}
