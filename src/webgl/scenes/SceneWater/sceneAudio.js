import SoundManager from '../../../core/utils/SoundManager';
import { randomStream } from './watershed';

const RATE = 24000;

function wav(duration, sample) {
  const frames = Math.round(RATE * duration);
  const bytes = new Uint8Array(44 + frames * 4);
  const header = new DataView(bytes.buffer);
  const write = (offset, value) => {
    for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i);
  };
  write(0, 'RIFF');
  header.setUint32(4, bytes.length - 8, true);
  write(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 2, true);
  header.setUint32(24, RATE, true);
  header.setUint32(28, RATE * 4, true);
  header.setUint16(32, 4, true);
  header.setUint16(34, 16, true);
  write(36, 'data');
  header.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < 2; ch++) {
      const value = Math.max(-1, Math.min(1, sample(i / RATE, ch)));
      header.setInt16(44 + (i * 2 + ch) * 2, Math.round(value * 32767), true);
    }
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return 'data:audio/wav;base64,' + btoa(binary);
}

function synthesizeRain() {
  const random = randomStream(4713498);
  const sounds = {};
  for (let n = 0; n < 4; n++) {
    const previous = [0, 0], air = [0, 0], spark = [0, 0];
    sounds['rain-air-' + n] = wav(0.47, (t, ch) => {
      const noise = random() * 2 - 1;
      air[ch] += (noise - air[ch]) * 0.21;
      const crisp = air[ch] - previous[ch];
      previous[ch] = air[ch];
      spark[ch] *= 0.985;
      if (random() < 0.0024) spark[ch] += 0.07 + random() * 0.2;
      const fade = Math.min(1, t / 0.092, (0.47 - t) / 0.096);
      return (crisp * (0.14 + spark[ch]) + air[ch] * 0.048) * fade;
    });
  }

  for (let pan = 0; pan < 3; pan++) for (let variant = 0; variant < 3; variant++) {
    const frequency = 1480 + variant * 330 + random() * 220;
    const gain = pan === 1 ? [0.77, 0.77] : pan === 0 ? [0.98, 0.46] : [0.46, 0.98];
    let previous = 0, signal = 0;
    sounds['rain-drop-' + pan + '-' + variant] = wav(0.105, (t, ch) => {
      if (ch === 0) {
        const noise = random() * 2 - 1;
        const tap = (noise - previous * 0.60) * Math.exp(-t * (385 + variant * 70)) * 0.28;
        previous = noise;
        const pitch = Math.PI * 2 * (frequency * t + 8.1 * (1 - Math.exp(-t * 54)));
        const water = (Math.sin(pitch) + Math.sin(pitch * 1.63) * 0.26) * Math.exp(-t * 124) * 0.19;
        signal = (tap + water) * Math.min(1, t * 1300);
      }
      return signal * gain[ch];
    });
  }
  return sounds;
}

const durations = { tap: 0.181, grab: 0.147, stretch: 0.234, release: 0.247, snap: 0.276, wake: 0.162, contact: 0.128 };
const volumes = { tap: 0.55, grab: 0.44, stretch: 0.43, release: 0.52, snap: 0.59, wake: 0.25, contact: 0.32 };

function drop(t, pitch, damping) {
  if (t < 0) return 0;
  const phase = Math.PI * 2 * (pitch * t + 3.5 * (1 - Math.exp(-t * 64)));
  return (Math.sin(phase) + Math.sin(phase * 1.62) * 0.19)
    * Math.min(1, t * 1150) * Math.exp(-t * damping);
}

function layer(name, duration, random) {
  const body = [0, 0], high = [0, 0], swell = [0, 0];
  const wind = name === 'wind';
  return wav(duration, (t, ch) => {
    const noise = random() * 2 - 1;
    body[ch] += (noise - body[ch]) * (wind ? 0.028 : 0.075);
    high[ch] += (noise - high[ch]) * 0.24;
    swell[ch] += (body[ch] - swell[ch]) * 0.009;
    const band = body[ch] - swell[ch];
    const spray = high[ch] - body[ch];
    const breath = 0.72 + 0.21 * Math.sin(t * (wind ? 7.0 : 4.4) + ch * 1.12)
      + 0.07 * Math.sin(t * 21 + ch);
    const fade = Math.min(1, t / 0.145, (duration - t) / 0.17);
    if (wind) return (band * 0.19 + spray * 0.027) * breath * fade;
    const lap = 0.61 + 0.24 * Math.sin(t * 5.5 + ch * 0.81) + 0.15 * Math.sin(t * 15.0 + ch * 1.71);
    return (band * 0.081 + spray * 0.038) * lap * fade;
  });
}

function gesture(name, side, random) {
  const duration = durations[name];
  const channels = side === 0 ? [1, 0.47] : side === 2 ? [0.47, 1] : [0.77, 0.77];
  let low = 0, grain = 0, sample = 0;
  return wav(duration, (t, ch) => {
    if (ch === 0) {
      const noise = random() * 2 - 1;
      low += (noise - low) * 0.14;
      grain += (noise - grain) * 0.49;
      const crisp = grain - low;
      const onset = Math.min(1, t * 1100);
      const tail = Math.max(0, Math.min(1, (duration - t) * 29));
      switch (name) {
        case 'tap':
          sample = (0.21 * drop(t, 765, 46) + 0.10 * drop(t - 0.029, 1210, 82)
            + crisp * 0.24 * Math.exp(-t * 154)) * onset;
          break;
        case 'grab':
          sample = (0.097 * drop(t - 0.009, 420, 56) + 0.29 * crisp * Math.exp(-t * 56)
            + 0.16 * low * Math.exp(-t * 38)) * onset;
          break;
        case 'stretch': {
          const rub = 0.24 + 0.76 * Math.sin(Math.PI * t / duration) ** 2;
          const slip = 0.48 + 0.52 * Math.sin(91 * t + Math.sin(47 * t) * 0.88) ** 2;
          const squeak = Math.sin(2 * Math.PI * (178 * t + 752 * t * t));
          sample = (crisp * 0.24 * slip + low * 0.17 + squeak * 0.036) * rub * Math.min(1, t / 0.019);
          break;
        }
        case 'release':
          sample = (0.19 * drop(t, 535, 37) + 0.10 * drop(t - 0.043, 970, 60)
            + 0.21 * crisp * Math.exp(-t * 55)) * onset;
          break;
        case 'snap':
          sample = (0.28 * drop(t, 346, 29) + 0.125 * drop(t - 0.083, 754, 56)
            + 0.31 * crisp * Math.exp(-t * 157)) * onset;
          break;
        case 'wake':
          sample = (crisp * 0.14 + low * 0.093 + drop(t - 0.041, 1190, 75) * 0.027)
            * Math.sin(Math.PI * t / duration) ** 1.5;
          break;
        default:
          sample = (crisp * 0.22 * Math.exp(-t * 67) + drop(t, 644, 86) * 0.070) * onset;
      }
      sample *= tail;
    }
    return sample * channels[ch];
  });
}

function samples() {
  const random = randomStream(602854);
  const sounds = synthesizeRain();
  for (let i = 0; i < 2; i++) {
    sounds['pond-ambience-' + i] = layer('water', 1.46, random);
    sounds['wind-ambience-' + i] = layer('wind', 0.91, random);
  }
  for (const name of Object.keys(durations)) {
    for (let side = 0; side < 3; side++) sounds[name + '-' + side] = gesture(name, side, random);
  }
  return sounds;
}

export function makeSceneAudio(seed) {
  const random = randomStream(seed ^ 492733);
  const queue = [];
  let started = false, ready = false;
  let airIn = 0, rainIn = 0, dropIn = 0, windIn = 0, stretchIn = 0, wakeIn = 0, contactIn = 0;
  const side = pan => pan < -0.22 ? 0 : pan > 0.22 ? 2 : 1;

  function play(name, volume, rate = 1) {
    if (SoundManager.muted) return;
    if (ready) SoundManager.play(name, { volume, rate });
    else if (started && queue.length < 8) queue.push({ name, volume, rate, at: performance.now() });
  }

  function unlock() {
    if (started || SoundManager.muted) return;
    started = true;
    if (window.location.protocol === 'file:' && SoundManager.volume === 0) SoundManager.volume = 1;
    SoundManager.resume();
    SoundManager.add(samples()).then(() => {
      ready = true;
      for (const entry of queue.splice(0)) {
        if (performance.now() - entry.at < 700) play(entry.name, entry.volume, entry.rate);
      }
    }).catch(() => { started = false; queue.length = 0; });
  }

  function cue(name, pan, strength = 1) {
    play(name + '-' + side(pan), volumes[name] * strength, 0.89 + random() * 0.22);
  }

  function stroke(pan, length, held) {
    if (!ready || wakeIn > 0 || length < 0.042) return;
    wakeIn = 0.126 + random() * 0.077;
    cue('wake', pan, Math.min(0.88, 0.19 + length * 1.5) * (held ? 0.92 : 0.79));
  }

  function collision(pan, speed) {
    if (!ready || contactIn > 0) return;
    contactIn = 0.11;
    cue('contact', pan, Math.min(0.8, 0.2 + speed * 0.18));
  }

  function impact(pan, rain) {
    if (!ready || dropIn > 0 || rain < 0.20) return;
    dropIn = 0.049 + random() * 0.075;
    play('rain-drop-' + side(pan) + '-' + Math.floor(random() * 3),
      rain * (0.24 + random() * 0.27), 0.82 + random() * 0.39);
  }

  function update(dt, rain, wind, tension, pan) {
    if (!ready) return;
    dropIn = Math.max(0, dropIn - dt);
    wakeIn = Math.max(0, wakeIn - dt);
    contactIn = Math.max(0, contactIn - dt);
    airIn -= dt;
    rainIn = rain > 0.045 ? rainIn - dt : 0;
    windIn = wind > 0.08 ? windIn - dt : 0;
    stretchIn = tension > 0.13 ? stretchIn - dt : 0;
    if (airIn <= 0) {
      airIn = 1.31;
      play('pond-ambience-' + Math.floor(random() * 2), 0.45 - rain * 0.13);
    }
    if (rain > 0.045 && rainIn <= 0) {
      rainIn = 0.355 + random() * 0.014;
      play('rain-air-' + Math.floor(random() * 4), rain * 0.43);
    }
    if (wind > 0.08 && windIn <= 0) {
      windIn = 0.76;
      play('wind-ambience-' + Math.floor(random() * 2), Math.min(0.72, wind * (0.43 - rain * 0.12)));
    }
    if (tension > 0.13 && stretchIn <= 0) {
      stretchIn = 0.25 - tension * 0.098;
      play('stretch-' + side(pan), volumes.stretch * tension ** 0.75, 0.77 + tension * 0.67);
    }
  }

  function setMuted(muted) {
    SoundManager.muted = muted;
    if (muted) {
      queue.length = 0;
      SoundManager.stopAll();
    }
  }

  return { get muted() { return SoundManager.muted; }, setMuted, unlock, update, impact, cue, stroke, collision };
}
