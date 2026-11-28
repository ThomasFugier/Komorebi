import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector2, Vector4 } from 'three';

export const MAX_SURFACE_RISE = 0.066;
const STEP = 1 / 60;
const CELL = 0.132;
const SPEED = 1.38;
const MEMORY = 2.2;
const TAIL = 0.92;
const GRADIENT_SCALE = 0.205 / CELL;
const half = DataUtils.toHalfFloat;
const REACH = 0.78;
const COUPLING = SPEED ** 2 / CELL ** 2 * STEP;

// Integral of the tapered pressure profile along a straight cursor segment.
function pressure(u, open, center) {
  const u2 = u * u;
  return u * (open * open * center + u2 * (
    -(4.9 * open * open + 2 * open * center) / 3
    + u2 * ((9.8 * open + center) / 5 - u2 * 0.7)));
}

function sweptPressure(along, across, length) {
  const lateral = across * across;
  if (lateral >= 1) return 0;
  const open = 1 - lateral;
  const extent = Math.sqrt(open);
  const near = Math.max(-extent, -along);
  const far = Math.min(extent, length - along);
  if (far <= near) return 0;
  const center = 1 - lateral * 4.9;
  return pressure(far, open, center) - pressure(near, open, center);
}

export function makeWake(watershed, width, height) {
  const columns = Math.ceil((width + 2.4) / CELL);
  const rows = Math.ceil((height + 2.4) / CELL);
  const x0 = -columns * CELL * 0.5;
  const z0 = -rows * CELL * 0.5;
  const size = columns * rows;
  const pixels = new Uint16Array(size * 4);
  const texture = new DataTexture(pixels, columns, rows, RGBAFormat, HalfFloatType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;

  const wakeActive = { value: 0 };
  const wakeFade = { value: 0 };
  const uniforms = {
    wake: { value: texture },
    wakeActive,
    wakeFade,
    wakeTexel: { value: new Vector2(1 / columns, 1 / rows) },
    wakeBounds: { value: new Vector4(x0, z0, 1 / (columns * CELL), 1 / (rows * CELL)) },
  };
  let surface = new Float32Array(size), speed = new Float32Array(size);
  let nextSurface = new Float32Array(size), nextSpeed = new Float32Array(size);
  const shore = new Float32Array(size);
  const coupling = new Float32Array(size);
  const driftX = new Float32Array(size), driftZ = new Float32Array(size);
  for (let row = 1; row < rows - 1; row++) {
    for (let column = 1; column < columns - 1; column++) {
      const x = x0 + (column + 0.5) * CELL, z = z0 + (row + 0.5) * CELL;
      const wet = watershed.distance(x, z);
      if (wet < 0.045) continue;
      const i = row * columns + column;
      const edge = Math.min(row, rows - row - 1, column, columns - column - 1) * CELL;
      shore[i] = 0.84 + 0.16 * Math.min(1, wet / 0.48, edge / 0.62);
      const depth = Math.max(0, Math.min(1, -watershed.bed(x, z) / 2));
      coupling[i] = COUPLING * (0.57 + depth * 0.41 + 0.06 * Math.sin(x * 0.93 + z * 0.71));
      const current = watershed.current(x, z);
      driftX[i] = current.x * STEP / CELL * 0.53;
      driftZ[i] = current.z * STEP / CELL * 0.53;
    }
  }
  let remaining = 0, accumulated = 0, time = 0;
  let dirty = false;

  function sweep(fromX, fromZ, x, z, power = 1) {
    const dx = x - fromX, dz = z - fromZ;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.008) return;
    const ux = dx / distance, uz = dz / distance;
    const reach = REACH;
    const span = distance / reach;
    const minX = Math.max(1, Math.floor((Math.min(fromX, x) - reach - x0) / CELL));
    const maxX = Math.min(columns - 2, Math.floor((Math.max(fromX, x) + reach - x0) / CELL));
    const minZ = Math.max(1, Math.floor((Math.min(fromZ, z) - reach - z0) / CELL));
    const maxZ = Math.min(rows - 2, Math.floor((Math.max(fromZ, z) + reach - z0) / CELL));

    let disturbed = false;
    for (let row = minZ; row <= maxZ; row++) {
      const worldZ = z0 + (row + 0.5) * CELL;
      const qz = worldZ - fromZ;
      for (let column = minX; column <= maxX; column++) {
        const i = row * columns + column;
        if (!shore[i]) continue;
        const worldX = x0 + (column + 0.5) * CELL;
        const qx = worldX - fromX;
        const along = (qx * ux + qz * uz) / reach;
        const across = (qz * ux - qx * uz) / reach;
        if (Math.abs(across) >= 1) continue;
        const wobble = Math.sin(worldX * 1.83 + worldZ * 1.22 - time * 2.5);
        const broad = sweptPressure(along * 1.08, across * 1.08, span * 1.08);
        const fine = sweptPressure(along * 1.94, (across + wobble * 0.16) * 1.94, span * 1.94);
        // Opposing bands leave alternating crests and troughs along the stroke.
        const lift = (broad * 0.83 - fine * (0.86 + wobble * 0.20)) * power;
        if (!lift) continue;
        surface[i] = Math.min(0.57, Math.max(-0.57, surface[i] - lift * 0.37));
        speed[i] = Math.min(2.32, Math.max(-2.32, speed[i] - lift * 2.45));
        disturbed = true;
      }
    }
    if (disturbed) {
      dirty = true;
      remaining = MEMORY;
      wakeActive.value = 1;
      wakeFade.value = 1;
    }
    return disturbed;
  }

  function step() {
    for (let row = 1; row < rows - 1; row++) {
      for (let column = 1; column < columns - 1; column++) {
        const i = row * columns + column;
        const boundary = shore[i];
        if (!boundary) continue;
        const h = surface[i];
        const left = surface[i - 1], right = surface[i + 1];
        const above = surface[i - columns], below = surface[i + columns];
        const diagonals = surface[i - columns - 1] + surface[i - columns + 1]
          + surface[i + columns - 1] + surface[i + columns + 1];
        const laplace = (4 * (left + right + above + below) + diagonals - 20 * h) / 6;
        const flowX = driftX[i], flowZ = driftZ[i];
        const upX = flowX > 0 ? i - 1 : i + 1;
        const upZ = flowZ > 0 ? i - columns : i + columns;
        const advectH = Math.abs(flowX) * (surface[upX] - h) + Math.abs(flowZ) * (surface[upZ] - h);
        const velocity = speed[i];
        const advectV = Math.abs(flowX) * (speed[upX] - velocity) + Math.abs(flowZ) * (speed[upZ] - velocity);
        const v = (velocity + advectV + laplace * coupling[i]) * 0.963 * boundary;
        nextSpeed[i] = v;
        nextSurface[i] = (h + advectH + v * STEP) * 0.9915 * boundary;
      }
    }
    const oldSurface = surface, oldSpeed = speed;
    surface = nextSurface;
    speed = nextSpeed;
    nextSurface = oldSurface;
    nextSpeed = oldSpeed;
  }

  function upload() {
    for (let row = 1; row < rows - 1; row++) {
      for (let column = 1; column < columns - 1; column++) {
        const i = row * columns + column;
        if (!shore[i]) continue;
        const p = i * 4;
        const top = i - columns, bottom = i + columns;
        const sx = (surface[i + 1] - surface[i - 1]) * 2
          + surface[top + 1] - surface[top - 1] + surface[bottom + 1] - surface[bottom - 1];
        const sz = (surface[bottom] - surface[top]) * 2
          + surface[bottom + 1] - surface[top + 1] + surface[bottom - 1] - surface[top - 1];
        pixels[p] = half(surface[i]);
        pixels[p + 1] = half(sx * GRADIENT_SCALE * 0.25);
        pixels[p + 2] = half(sz * GRADIENT_SCALE * 0.25);
        pixels[p + 3] = half(speed[i] * 0.16);
      }
    }
    texture.needsUpdate = true;
  }

  function update(dt) {
    time += dt;
    if (!wakeActive.value) return;
    remaining -= dt;
    if (remaining <= 0) {
      wakeActive.value = 0;
      wakeFade.value = 0;
      accumulated = 0;
      dirty = false;
      surface.fill(0);
      speed.fill(0);
      nextSurface.fill(0);
      nextSpeed.fill(0);
      pixels.fill(0);
      texture.needsUpdate = true;
      return;
    }
    const tail = Math.min(1, remaining / TAIL);
    wakeFade.value = tail * tail * (3 - 2 * tail);
    accumulated += dt;
    while (accumulated >= STEP) {
      step();
      accumulated -= STEP;
      dirty = true;
    }
    if (dirty) {
      upload();
      dirty = false;
    }
  }

  return { uniforms, sweep, update, dispose: () => texture.dispose() };
}
