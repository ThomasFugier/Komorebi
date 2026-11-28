const TAU = 2 * Math.PI;

export const BIOMES = ['river', 'lake', 'pond'];
const riverProfile = [12, 9.5, 3.45, 0.8, -2.5, -8.0, -12.5, -15];
const riverStart = -24;
const riverStep = 7;

function riverCenter(riverKnots, z) {
  const u = (z - riverStart) / riverStep;
  const i = Math.min(riverKnots.length - 2, Math.max(0, Math.floor(u)));
  const t = u - i;
  const a = riverKnots[i];
  const b = riverKnots[i + 1];
  const m0 = (b - riverKnots[Math.max(i - 1, 0)]) * 0.5;
  const m1 = (riverKnots[Math.min(i + 2, riverKnots.length - 1)] - a) * 0.5;
  return a + t * (m0 + t * (3 * (b - a) - 2 * m0 - m1 + t * (2 * (a - b) + m0 + m1)));
}

export function makeWatershed(biome, width, height, seed = 0) {
  const river = biome === 'river';
  const pond = biome === 'pond';
  const random = randomStream(seed ^ 983933);
  const aspect = width / height;
  const wide = Math.min(1, Math.max(0, (aspect - 1) / 0.83));
  const rx = width * (pond ? 0.42 + wide * 0.020 : 0.67 - wide * 0.080)
    * (0.94 + random() * 0.12);
  const rz = (pond ? (aspect < 1 ? height * 0.426 : height * (0.402 + wide * 0.047)) : height * (0.63 - wide * 0.043))
    * (0.93 + random() * 0.14);
  const shoreAngle = random() * TAU;
  const smallAngle = random() * TAU;
  const bedAngle = random() * TAU;
  const bowl = 2.25 + random() * 0.40;
  const bankBend = 0.32 + random() * 0.24;
  const channelScale = Math.min(1, width / 15);
  const centerScale = Math.min(1, width / 19);
  const direction = random() < 0.5 ? 1 : -1;
  const offset = (random() - 0.5) * 1.88;
  const knots = riverProfile.map(x => direction * x + offset + (random() - 0.5) * 3.65);
  const riverSize = 5.0 + random() * 0.74;
  const middle = riverCenter(knots, 0);
  function center(z) {
    const curve = riverCenter(knots, z) * centerScale;
    if (!wide) return curve;
    const span = width * 0.34;
    const swept = (riverCenter(knots, z * 1.41) - middle) * 1.48
      + width * 0.08 * Math.sin(z / height * 4.2 + shoreAngle);
    return curve * (1 - wide) + span * Math.tanh(swept / span) * wide;
  }
  const riverHalfWidth = z => riverSize * channelScale * (1 - wide)
    + width * (0.245 + 0.024 * Math.cos(z / height * 4.0 + bankBend + shoreAngle)) * wide
    + (0.52 * Math.cos(z * bankBend + shoreAngle) + 0.36 * Math.sin(z * 0.78 + smallAngle)) * channelScale;

  function distance(x, z) {
    if (river) {
      return (riverHalfWidth(z) - Math.abs(x - center(z))) * 0.9
        + 0.11 * Math.cos(z * 2.2 + x * 1.2 + shoreAngle) + 0.04 * Math.sin(z * 3.2 - x * 2.1 + smallAngle);
    }
    const u = x / rx, v = z / rz;
    const angle = Math.atan2(v, u);
    const edge = 1 + 0.07 * Math.sin(angle * 3 + shoreAngle)
                   + 0.04 * Math.cos(angle * 5 + smallAngle)
                   + 0.018 * Math.sin(angle * 11 + bedAngle);
    const radius = Math.hypot(u, v);
    const smallest = Math.min(rx, rz);
    const scale = wide && radius > 0.01
      ? smallest + (radius / Math.hypot(u / rx, v / rz) - smallest) * wide * 0.77
      : smallest;
    return (edge - radius) * scale;
  }

  const still = { x: 0, z: 0 };
  function current(x, z) {
    if (!river) return still;
    const lane = (x - center(z)) / riverHalfWidth(z);
    const speed = 0.43 + 0.76 * Math.max(0, 1 - lane * lane);
    const tangent = (center(z + 0.05) - center(z - 0.05)
      + lane * (riverHalfWidth(z + 0.05) - riverHalfWidth(z - 0.05))) / 0.1;
    return { x: tangent * speed, z: speed };
  }

  function bed(x, z) {
    const d = distance(x, z);
    const variation = Math.sin(x * 0.76 + z * 0.4 + bedAngle) * Math.cos(z * 0.79 - x * 0.23 + smallAngle);
    if (d >= 0) return -0.025 - bowl * (1 - Math.exp(-d * 0.55)) + variation * Math.min(d * 0.15, 0.23);
    return 0.55 * (1 - Math.exp(d * 1.7)) + variation * Math.min(-d * 0.12, 0.14);
  }

  return { seed, river, pond, wide, center, riverHalfWidth, distance, current, bed };
}

export function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function seedPads(watershed, width, height) {
  const random = randomStream(watershed.seed ^ 391007);
  const pads = [];
  const lake = !watershed.river && !watershed.pond;
  const roll = random();
  const cover = lake && roll < 0.14;
  const layout = lake ? (roll - 0.14) / 0.86 : roll;
  const packCount = layout >= 0.32 ? 2 + Math.floor(random() * 4) : 0;
  const mixed = layout >= 0.68;
  const extentX = width * 0.5;
  const extentZ = height * 0.5;
  const viewScale = Math.min(1, Math.max(0, (width - 9.6) / 12));
  const heroBase = 0.91 + 0.15 * viewScale;
  const heroRange = 0.23 + 0.03 * viewScale;

  function sample() {
    const z = (random() * 2 - 1) * extentZ * 0.95;
    const x = watershed.river
      ? watershed.center(z) + (random() * 2 - 1) * watershed.riverHalfWidth(z)
      : (random() * 2 - 1) * extentX * 0.96;
    return { x, z };
  }

  function fits(x, z, radius, gap, priorPackEnd = 0) {
    if (Math.abs(x) + radius > extentX * 0.982 || Math.abs(z) + radius > extentZ * 0.96) return false;
    if (watershed.distance(x, z) < radius * 0.94 + 0.085) return false;
    return pads.every((pad, index) => {
      const limit = (radius + pad.radius) * (index < priorPackEnd ? 1.16 : gap);
      return (pad.x - x) ** 2 + (pad.z - z) ** 2 >= limit * limit;
    });
  }

  function add(x, z, radius) {
    pads.push({
      x, z, homeX: x, homeZ: z, radius, phase: random() * TAU, angle: random() * TAU,
      hue: random(), vx: 0, vz: 0, turn: 0, spin: 0
    });
  }

  if (cover) {
    const typical = Math.min(1.20, Math.max(0.84, Math.sqrt(width * height / 555)));
    const pitch = typical * 1.87;
    const line = pitch * Math.sqrt(3) / 2;
    const origin = random() * pitch;
    const gap = 0.921;
    function fitDense(x, z, nominal, min) {
      let radius = Math.min(nominal, (watershed.distance(x, z) - 0.085) / 0.94);
      for (const pad of pads) {
        const distanceSquared = (pad.x - x) ** 2 + (pad.z - z) ** 2;
        const limit = (radius + pad.radius) * gap;
        if (distanceSquared < limit * limit) radius = Math.sqrt(distanceSquared) / gap - pad.radius;
        if (radius < min) return;
      }
      if (radius >= min) add(x, z, radius);
    }

    // A jittered hexagonal packing gives dense cover without lining up every leaf edge.
    let row = 0;
    for (let z = -extentZ - line + random() * line; z <= extentZ + line; z += line) {
      for (let x = -extentX - pitch + origin + (row % 2) * pitch * 0.5; x <= extentX + pitch; x += pitch) {
        fitDense(x + (random() - 0.5) * pitch * 0.12, z + (random() - 0.5) * line * 0.13,
          typical * (0.87 + random() * 0.24), typical * 0.44);
      }
      row++;
    }
    const extra = Math.min(320, pads.length + Math.ceil(pads.length * 0.24));
    for (let i = 0; i < 890 && pads.length < extra; i++) {
      const point = sample();
      fitDense(point.x, point.z, typical * 0.82, typical * 0.26);
    }
    return pads;
  }

  const centers = [];
  const small = width < 14;
  for (let i = 0; i < packCount; i++) {
    let chosen = null;
    let best = -Infinity;
    for (let attempt = 0; attempt < 125; attempt++) {
      const { x, z } = sample();
      const shore = watershed.distance(x, z);
      const edge = Math.min(extentX - Math.abs(x), extentZ - Math.abs(z));
      if (shore < 1.16 || edge < 1.05) continue;
      const nearest = centers.reduce((d, c) => Math.min(d, Math.hypot(c.x - x, c.z - z)), Infinity);
      if (nearest < (small ? 2.80 : 3.42)) continue;
      const score = Math.min(5.8, nearest) * 0.72 + Math.min(2.3, shore, edge) * 0.65 + random() * 2.2;
      if (score > best) {
        chosen = { x, z };
        best = score;
      }
    }
    if (!chosen) break;
    centers.push(chosen);
  }

  for (const center of centers) {
    const nearest = centers.reduce((d, c) => c === center ? d : Math.min(d, Math.hypot(c.x - center.x, c.z - center.z)), Infinity);
    const reach = Math.min(small ? 2.42 : 3.58, nearest * 0.478);
    const first = pads.length;
    const main = Math.min(heroBase + random() * heroRange, watershed.distance(center.x, center.z) * 0.72,
      reach * 0.45, (extentX - Math.abs(center.x)) * 0.80, (extentZ - Math.abs(center.z)) * 0.80);
    if (!fits(center.x, center.z, main, 0.927, first)) continue;
    add(center.x, center.z, main);
    const count = small ? 5 + Math.floor(random() * 3) : 6 + Math.floor(random() * 6);
    for (let attempt = 0; pads.length - first < count && attempt < 210; attempt++) {
      const root = pads[first + Math.floor(random() * (pads.length - first))];
      const radius = (small ? 0.43 : 0.48) + random() ** 1.75 * (small ? 0.42 : 0.56);
      const angle = random() * TAU;
      const offset = (root.radius + radius) * (0.929 + random() * 0.092);
      const x = root.x + Math.cos(angle) * offset, z = root.z + Math.sin(angle) * offset;
      if (Math.hypot(x - center.x, z - center.z) + radius * 0.32 > reach) continue;
      if (fits(x, z, radius, 0.926, first)) add(x, z, radius);
    }
  }

  if (!packCount || mixed || pads.length < 8) {
    const scattered = mixed ? (small ? 5 : 9) : packCount ? 4 : Math.min(25, Math.max(12, Math.round(width * 0.80)));
    for (let attempt = 0, planted = 0; planted < scattered && attempt < 1050; attempt++) {
      const { x, z } = sample();
      if (mixed && centers.some(c => Math.hypot(c.x - x, c.z - z) < (small ? 1.91 : 2.53))) continue;
      const radius = random() < 0.12 && attempt < 390
        ? heroBase + random() * heroRange : 0.49 + random() ** 1.32 * (0.49 + 0.10 * viewScale);
      if (fits(x, z, radius, mixed ? 1.13 : 1.21)) {
        add(x, z, radius);
        planted++;
      }
    }
  }
  return pads;
}
