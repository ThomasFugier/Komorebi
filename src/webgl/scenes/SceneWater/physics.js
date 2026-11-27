export const STEP = 1 / 120;
const FREE_REACH = 1.52;
const ELASTIC_REACH = 2.55;
const BREAK_REACH = 4.55;
const HOVER_REACH = 1.86;
const CURSOR_CLEARANCE = 0.76;

export function padAt(pads, x, z, allowDisplaced = false) {
  let selected = null;
  let closest = Infinity;
  let displaced = null;
  let nearestAnchor = Infinity;
  for (const pad of pads) {
    const distance = Math.hypot(x - pad.x, z - pad.z);
    if (distance <= pad.radius * 1.08 && distance < closest) {
      selected = pad;
      closest = distance;
    }
    if (allowDisplaced && pad.hovered && distance < pad.radius + HOVER_REACH + 0.12) {
      const anchor = Math.hypot(x - pad.homeX, z - pad.homeZ);
      if (anchor <= pad.radius + 0.21 && anchor < nearestAnchor) {
        displaced = pad;
        nearestAnchor = anchor;
      }
    }
  }
  return selected ?? displaced;
}

const grids = new WeakMap();

function collisionGrid(pads) {
  let grid = grids.get(pads);
  if (!grid) {
    const size = pads.reduce((width, pad) => Math.max(width, pad.radius * 1.88), 1);
    grid = { size, heads: new Map(), links: new Int32Array(pads.length) };
    grids.set(pads, grid);
  }
  return grid;
}

function indexPads(pads, { size, heads, links }) {
  heads.clear();
  for (let i = 0; i < pads.length; i++) {
    const { x, z } = pads[i];
    const key = Math.floor(z / size) * 4096 + Math.floor(x / size);
    links[i] = heads.get(key) ?? -1;
    heads.set(key, i);
  }
}

function solveContact(a, b, grabbed, onContact) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const radius = (a.radius + b.radius) * 0.91;
  const squared = dx * dx + dz * dz;
  if (squared >= radius * radius) return;
  const distance = Math.sqrt(squared);
  const overlap = radius - distance;
  const nx = distance > 0.0001 ? dx / distance : 1;
  const nz = distance > 0.0001 ? dz / distance : 0;
  const inverseA = (a === grabbed ? 0.35 : 1) / (a.radius ** 2);
  const inverseB = (b === grabbed ? 0.35 : 1) / (b.radius ** 2);
  const total = inverseA + inverseB;
  a.x -= nx * overlap * inverseA / total;
  a.z -= nz * overlap * inverseA / total;
  b.x += nx * overlap * inverseB / total;
  b.z += nz * overlap * inverseB / total;
  const closing = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
  if (closing < 0) {
    if (closing < -0.64 && (a === grabbed || b === grabbed)) {
      onContact?.((a.x + b.x) * 0.5, -closing);
    }
    const impulse = -1.12 * closing / total;
    a.vx -= nx * impulse * inverseA;
    a.vz -= nz * impulse * inverseA;
    b.vx += nx * impulse * inverseB;
    b.vz += nz * impulse * inverseB;
  }
}

function solveCursor(pad, pointer, shoreDistance) {
  const dx = pad.x - pointer.x, dz = pad.z - pointer.z;
  const distance = Math.hypot(dx, dz);
  const overlap = pad.radius + CURSOR_CLEARANCE - distance;
  if (overlap <= 0) return;
  let nx = distance > 0.0001 ? dx / distance : Math.cos(pad.phase);
  let nz = distance > 0.0001 ? dz / distance : Math.sin(pad.phase);

  // Near a bank, slide along it when a radial correction would push onto land.
  const travel = Math.min(0.096, overlap * 0.86);
  const margin = pad.radius * 0.85;
  if (shoreDistance(pad.x + nx * travel, pad.z + nz * travel) < margin) {
    const left = shoreDistance(pad.x - nz * travel, pad.z + nx * travel);
    const right = shoreDistance(pad.x + nz * travel, pad.z - nx * travel);
    if (Math.max(left, right) >= margin) {
      const side = left > right ? 1 : -1;
      const tx = -nz * side;
      nz = nx * side;
      nx = tx;
    }
  }
  pad.x += nx * travel;
  pad.z += nz * travel;
  const inward = Math.min(0, pad.vx * nx + pad.vz * nz);
  pad.vx -= nx * inward;
  pad.vz -= nz * inward;
}

export function stepPads(pads, pointer, shoreDistance, currentAt, time, wind, onContact) {
  const grabbed = pointer.grabbed;
  let dragX, dragZ;
  if (grabbed) {
    const dx = pointer.x + pointer.offsetX - grabbed.homeX;
    const dz = pointer.z + pointer.offsetZ - grabbed.homeZ;
    const requested = Math.hypot(dx, dz);
    const pull = Math.max(0, requested - FREE_REACH);
    const reach = Math.min(requested, FREE_REACH) + ELASTIC_REACH * (1 - Math.exp(-pull / ELASTIC_REACH));
    const scale = reach / Math.max(0.0001, requested);
    dragX = grabbed.homeX + dx * scale;
    dragZ = grabbed.homeZ + dz * scale;

    const resistance = Math.min(1, Math.max(0, (requested - 1.76) / 3.11));
    grabbed.tension = (grabbed.tension ?? 0) + (resistance - (grabbed.tension ?? 0)) * (1 - Math.exp(-STEP * 20));
    grabbed.tugX = dx / Math.max(0.0001, requested);
    grabbed.tugZ = dz / Math.max(0.0001, requested);
    const strain = pointer.overload ?? 0;
    pointer.overload = requested > BREAK_REACH
      ? strain + STEP * (0.83 + Math.min(1.7, (requested - BREAK_REACH) * 1.46))
      : Math.max(0, strain - STEP * 2.7);
    if (pointer.overload >= 0.39) {
      pointer.grabbed = null;
      pointer.released = grabbed;
      pointer.overload = 0;
      grabbed.vx = grabbed.vx * 0.29 + (grabbed.homeX - grabbed.x) * 2.8;
      grabbed.vz = grabbed.vz * 0.29 + (grabbed.homeZ - grabbed.z) * 2.8;
    }
  }

  for (const pad of pads) {
    const current = currentAt(pad.x, pad.z);
    const held = pad === pointer.grabbed;
    if (!held && pad.tension) pad.tension *= Math.exp(-STEP * 17);
    const sway = time * 1.14 + pad.phase;
    const targetX = held ? dragX : pad.homeX + Math.sin(sway) * 0.045;
    const targetZ = held ? dragZ : pad.homeZ + Math.cos(sway * 0.85) * 0.045;
    const stretch = Math.hypot(pad.x - pad.homeX, pad.z - pad.homeZ);
    const spring = held ? 94 : 15 + 8 * stretch * stretch;
    const windForce = held ? 0 : 4.3 * (0.7 + pad.radius * 0.45);
    let forceX = (targetX - pad.x) * spring + current.x * 2.5 + (wind?.x ?? 0) * windForce;
    let forceZ = (targetZ - pad.z) * spring + current.z * 2.5 + (wind?.z ?? 0) * windForce;
    pad.hovered = false;
    if (pointer.active && !held && pad !== pointer.released) {
      const dx = pad.x - pointer.x;
      const dz = pad.z - pointer.z;
      const distance = Math.hypot(dx, dz);
      const reach = pad.radius + HOVER_REACH;
      if (distance < reach) {
        pad.hovered = true;
        const strength = 48 * (1 - distance / reach) ** 1.30;
        const nx = distance > 0.0001 ? dx / distance : Math.cos(pad.phase);
        const nz = distance > 0.0001 ? dz / distance : Math.sin(pad.phase);
        forceX += nx * strength;
        forceZ += nz * strength;
        pad.spin += (nx * Math.sin(pad.phase) - nz * Math.cos(pad.phase)) * strength * STEP * 0.17;
      }
    }
    const damping = Math.exp(-(held ? 14 : 5.6) * STEP);
    pad.vx = (pad.vx + forceX * STEP) * damping;
    pad.vz = (pad.vz + forceZ * STEP) * damping;
    pad.x += pad.vx * STEP;
    pad.z += pad.vz * STEP;
    pad.spin += (-pad.turn * 11 - pad.spin * 4 + current.x * 0.25) * STEP;
    pad.turn += pad.spin * STEP;
  }

  const grid = pads.length > 42 ? collisionGrid(pads) : null;
  for (let iteration = 0; iteration < 4; iteration++) {
    if (grid) indexPads(pads, grid);
    for (let i = 0; i < pads.length; i++) {
      const a = pads[i];
      if (grid) {
        const { heads, links, size } = grid;
        const x = Math.floor(a.x / size), z = Math.floor(a.z / size);
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            let j = heads.get((z + dz) * 4096 + x + dx) ?? -1;
            while (j > i) {
              solveContact(a, pads[j], pointer.grabbed, onContact);
              j = links[j];
            }
          }
        }
      } else {
        for (let j = i + 1; j < pads.length; j++) solveContact(a, pads[j], pointer.grabbed, onContact);
      }
      if (a.hovered) solveCursor(a, pointer, shoreDistance);
      const clearance = shoreDistance(a.x, a.z);
      const margin = a.radius * 0.85;
      if (clearance >= margin) continue;
      const e = 0.04;
      const dx = shoreDistance(a.x + e, a.z) - shoreDistance(a.x - e, a.z);
      const dz = shoreDistance(a.x, a.z + e) - shoreDistance(a.x, a.z - e);
      const length = Math.hypot(dx, dz);
      if (length < 0.00001) continue;
      const nx = dx / length;
      const nz = dz / length;
      a.x += nx * (margin - clearance);
      a.z += nz * (margin - clearance);
      const outward = a.vx * nx + a.vz * nz;
      if (outward < 0) {
        a.vx -= outward * nx;
        a.vz -= outward * nz;
      }
    }
  }
}
