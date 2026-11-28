import { DynamicDrawUsage, InstancedMesh, MeshBasicMaterial, Object3D, SphereGeometry, Vector3 } from 'three';
import { randomStream } from './watershed';

const POINTER_LIMIT = 64;
const LIMIT = POINTER_LIMIT + 64;
const GRAVITY = 13.5;
const SURFACE = 0.045;

export function makeSplash(watershed) {
  const random = randomStream(watershed.seed ^ 314117);
  const mesh = new InstancedMesh(new SphereGeometry(1, 9, 6),
    new MeshBasicMaterial({ color: 0xfafcff, toneMapped: false }), LIMIT);
  mesh.name = 'pointer-splash';
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.count = 0;

  const drops = Array.from({ length: LIMIT }, () => ({ active: false }));
  const stamp = new Object3D();
  const up = new Vector3(0, 1, 0);
  const direction = new Vector3();
  let next = 0, cooldown = 0;
  let nextRain = POINTER_LIMIT, rainCooldown = 0;

  function burst(x, z, strength, driftX = 0, driftZ = 0, rim = 0) {
    if (watershed.distance(x, z) <= 0.10) return false;
    const count = 2 + Math.round(strength * 3) + (rim ? 3 : 0);
    const phase = rim ? random() * Math.PI * 2 : 0;
    for (let i = 0; i < count; i++) {
      const angle = rim ? phase + Math.PI * 2 * (i + random() * 0.51) / count : random() * Math.PI * 2;
      const spread = 0.60 + random() * (1.02 + strength * 0.6);
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const offset = rim ? rim * (0.88 + random() * 0.22) : 0.04;
      const startX = x + dx * offset, startZ = z + dz * offset;
      if (rim && watershed.distance(startX, startZ) < 0.03) continue;
      const drop = drops[next];
      next = (next + 1) % POINTER_LIMIT;
      drop.active = true;
      drop.x = startX;
      drop.y = SURFACE + 0.02;
      drop.z = startZ;
      drop.vx = dx * spread + driftX * 0.69;
      drop.vy = 1.45 + random() * 0.86 + strength * 0.59;
      drop.vz = dz * spread + driftZ * 0.69;
      drop.radius = 0.019 + random() * 0.018 + strength * 0.005;
    }
    return true;
  }

  function sweep(fromX, fromZ, x, z, dt) {
    if (cooldown > 0) return;
    const dx = x - fromX, dz = z - fromZ;
    const distance = Math.hypot(dx, dz);
    const speed = distance / Math.max(1 / 100, dt);
    if (speed < 3.8 || distance < 0.031) return;
    const strength = Math.min(1, 0.30 + (speed - 3.8) * 0.063);
    if (burst(fromX + dx * 0.82, fromZ + dz * 0.82, strength, dx / distance, dz / distance)) {
      cooldown = 0.069;
    }
  }

  function rainImpact(x, z, intensity, driftX = 0, driftZ = 0) {
    if (rainCooldown > 0 || intensity < 0.075) return;
    rainCooldown = 0.032 + random() * 0.031;
    const count = intensity > 0.65 && random() < 0.43 ? 3 : 2;
    const phase = random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = phase + (i + random() * 0.42) * Math.PI * 2 / count;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const spread = 0.58 + random() * 0.94;
      const drop = drops[nextRain];
      nextRain = nextRain + 1 < LIMIT ? nextRain + 1 : POINTER_LIMIT;
      drop.active = true;
      drop.x = x + dx * 0.023;
      drop.y = SURFACE + 0.025;
      drop.z = z + dz * 0.023;
      drop.vx = dx * spread + driftX;
      drop.vz = dz * spread + driftZ;
      drop.vy = 0.97 + random() * 0.87;
      drop.radius = 0.013 + random() * 0.011;
    }
  }

  function update(dt) {
    cooldown -= dt;
    rainCooldown -= dt;
    let visible = 0;
    for (const drop of drops) {
      if (!drop.active) continue;
      drop.x += drop.vx * dt;
      drop.z += drop.vz * dt;
      drop.y += (drop.vy - GRAVITY * dt * 0.5) * dt;
      drop.vy -= GRAVITY * dt;
      const floor = Math.max(SURFACE, watershed.bed(drop.x, drop.z));
      if (drop.vy <= 0 && drop.y <= floor) {
        drop.active = false;
        continue;
      }
      const size = drop.radius * (drop.vy < 0 ? 0.70 + 0.30 * Math.min(1, (drop.y - floor) * 7) : 1);
      stamp.position.set(drop.x, Math.max(drop.y, floor), drop.z);
      direction.set(drop.vx, drop.vy, drop.vz).normalize();
      stamp.quaternion.setFromUnitVectors(up, direction);
      stamp.scale.set(size, size * (1.26 + Math.min(0.43, Math.abs(drop.vy) * 0.15)), size);
      stamp.updateMatrix();
      mesh.setMatrixAt(visible++, stamp.matrix);
    }
    mesh.count = visible;
    if (visible) mesh.instanceMatrix.needsUpdate = true;
  }

  return { mesh, burst, sweep, update, rainImpact, around: pad => burst(pad.x, pad.z, 0.96, 0, 0, pad.radius) };
}
