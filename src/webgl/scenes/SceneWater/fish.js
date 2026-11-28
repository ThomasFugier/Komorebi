import {
  DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  NoBlending, Object3D, ShaderMaterial, Shape, ShapeGeometry
} from 'three';
import { randomStream } from './watershed';
import { sceneLight } from './lighting';
import { shadowLight } from './sunShadows';
import { noise, waterPalette } from './waterPalette';

const SIGHT = 3.45;
const SEPARATION = 0.39;
const BANK_MARGIN = 0.59;
const CURSOR_CLEARANCE = 0.70;
const detours = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map(step => {
  const angle = step * Math.PI / 6;
  return [Math.cos(angle), Math.sin(angle)];
});
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const vertexShader = /* glsl */`
  attribute float swim;
  attribute float stroke;
  attribute float waterDepth;
  varying float vWaterDepth;
  varying vec2 world;
  void main() {
    vec3 p = position;
    p.x += sin(swim + p.z * 4.1) * stroke * smoothstep(0.0, 0.76, -p.z);
    vec4 positionInSchool = instanceMatrix * vec4(p, 1.0);
    vWaterDepth = waterDepth;
    world = (modelMatrix * positionInSchool).xz;
    gl_Position = projectionMatrix * modelViewMatrix * positionInSchool;
  }
`;

const fragmentShader = /* glsl */`
  uniform float time;
  varying float vWaterDepth;
  varying vec2 world;
  ${sceneLight}
  ${shadowLight}
  ${noise}
  ${waterPalette}
  void main() {
    float dapple = waterDapple(world, time);
    vec3 water = waterBodyColor(world, vWaterDepth, dapple) * waterCoverTint() + waterSkyGlow(world, dapple);
    float shade = sunVisibility(vec3(world.x, 0.0, world.y), vec3(0.0, 1.0, 0.0));
    vec3 silhouette = litScene(water * mix(1.0, shade, 0.81)) * vec3(0.57, 0.63, 0.69);
    gl_FragColor = vec4(silhouette, 1.0);
    #include <colorspace_fragment>
  }
`;

function silhouette() {
  const shape = new Shape();
  shape.moveTo(0, 0.55);
  shape.bezierCurveTo(0.28, 0.54, 0.29, 0.21, 0.19, -0.05);
  shape.quadraticCurveTo(0.12, -0.25, 0.051, -0.43);
  shape.quadraticCurveTo(0.12, -0.49, 0.21, -0.62);
  shape.quadraticCurveTo(0.25, -0.74, 0.19, -0.72);
  shape.quadraticCurveTo(0.07, -0.65, 0, -0.61);
  shape.quadraticCurveTo(-0.07, -0.65, -0.19, -0.72);
  shape.quadraticCurveTo(-0.25, -0.74, -0.21, -0.62);
  shape.quadraticCurveTo(-0.12, -0.49, -0.051, -0.43);
  shape.quadraticCurveTo(-0.12, -0.25, -0.19, -0.05);
  shape.bezierCurveTo(-0.29, 0.21, -0.28, 0.54, 0, 0.55);
  return new ShapeGeometry(shape, 8).rotateX(Math.PI / 2);
}

function wetArea(watershed, width, height) {
  const columns = 32, rows = 26;
  let wet = 0;
  for (let row = 0; row < rows; row++) {
    const z = ((row + 0.5) / rows - 0.5) * height;
    for (let column = 0; column < columns; column++) {
      const x = ((column + 0.5) / columns - 0.5) * width;
      if (watershed.distance(x, z) > 0.62) wet++;
    }
  }
  return width * height * wet / (rows * columns);
}

function smooth(min, max, value) {
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

// Last-resort clearance for a pointer jump or a fish pinned against a bank.
function keepClear(fish, pointer, distance) {
  const dx = fish.x - pointer.x, dz = fish.z - pointer.z;
  const gap = Math.hypot(dx, dz);
  if (gap >= CURSOR_CLEARANCE) return;
  const nx = gap > 0.001 ? dx / gap : Math.sin(fish.heading);
  const nz = gap > 0.001 ? dz / gap : Math.cos(fish.heading);
  for (const radius of [CURSOR_CLEARANCE, 1.12]) {
    for (const [cos, sin] of detours) {
      const x = pointer.x + (nx * cos - nz * sin) * radius;
      const z = pointer.z + (nx * sin + nz * cos) * radius;
      if (distance(x, z) < BANK_MARGIN) continue;
      fish.x = x;
      fish.z = z;
      return;
    }
  }
}

function makeSchool(watershed, width, height, count, random, routePhase, side) {
  const fish = Array.from({ length: count }, () => ({
    x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0, heading: 0, turnRate: 0, alarm: 0, regroup: 0,
    phase: random() * Math.PI * 2, size: 0.30 + random() * 0.22
  }));

  const spanX = Math.min(5.8, width * 0.23);
  const spanZ = Math.min(5.8, height * 0.29);
  const limitX = width * 0.46;
  const limitZ = height * 0.45;
  const notice = Math.min(8.9, 5.7 + width * 0.095);
  const compactRadius = 0.28 + Math.sqrt(count) * 0.137;
  const splitX = side !== 0 && !watershed.river && width >= height;
  const offsetX = splitX ? side * width * 0.20 : 0;
  const offsetZ = splitX ? 0 : side * height * 0.22;
  const patrolX = spanX * (watershed.river ? 0.25 : splitX ? 0.43 : side ? 0.64 : 1);
  const patrolZ = spanZ * (offsetZ ? 0.44 : side ? 0.66 : 1);
  let initialized = false;
  let lastPointerX, lastPointerZ;
  let leadX = 0, leadZ = 0;
  let escapeX = 0, escapeZ = 0, escapeSide = 1, schoolAlarm = 0;

  function update(dt, pointer, time) {
    const route = time * 0.26 + routePhase;
    const guideZ = offsetZ + Math.sin(route) * patrolZ;
    const guideX = (watershed.river ? watershed.center(guideZ) : offsetX)
      + Math.cos(route * (watershed.river ? 1 : 2)) * patrolX;
    if (!initialized) {
      for (let i = 0; i < fish.length; i++) {
        const f = fish[i];
        const phi = i * GOLDEN_ANGLE + routePhase;
        let radius = 0.25 * Math.sqrt(i);
        do {
          f.x = guideX + Math.cos(phi) * radius;
          f.z = guideZ + Math.sin(phi) * radius;
          radius *= 0.65;
        } while (radius > 0.12 && watershed.distance(f.x, f.z) < 0.75);
        f.vz = Math.cos(route) >= 0 ? 0.79 : -0.79;
        f.heading = f.vz > 0 ? 0 : Math.PI;
      }
      initialized = true;
    }

    let centerX = 0, centerZ = 0, velocityX = 0, velocityZ = 0;
    for (const f of fish) {
      centerX += f.x;
      centerZ += f.z;
      velocityX += f.vx;
      velocityZ += f.vz;
    }
    centerX /= count;
    centerZ /= count;
    velocityX /= count;
    velocityZ /= count;

    let threat = 0;
    if (pointer.active) {
      const stepX = lastPointerX === undefined ? 0 : pointer.x - lastPointerX;
      const stepZ = lastPointerZ === undefined ? 0 : pointer.z - lastPointerZ;
      const scale = Math.min(0.18 / Math.max(dt, 0.008), 2.0 / Math.max(0.001, Math.hypot(stepX, stepZ)));
      const easing = 1 - Math.exp(-dt * 22);
      leadX += (stepX * scale - leadX) * easing;
      leadZ += (stepZ * scale - leadZ) * easing;
      lastPointerX = pointer.x;
      lastPointerZ = pointer.z;

      const dx = centerX - pointer.x, dz = centerZ - pointer.z;
      const projectedX = dx + velocityX * 0.55 - leadX;
      const projectedZ = dz + velocityZ * 0.55 - leadZ;
      const gap = Math.min(Math.hypot(dx, dz), Math.hypot(projectedX, projectedZ));
      threat = 1 - smooth(notice * 0.56, notice + compactRadius, gap);
      if (threat > 0.001) {
        const aheadX = dx - leadX * 0.45;
        const aheadZ = dz - leadZ * 0.45;
        const away = Math.atan2(aheadZ, aheadX);
        const nx = Math.cos(away), nz = Math.sin(away);
        if (schoolAlarm < 0.07) {
          const left = watershed.distance(centerX - nz * 2.4, centerZ + nx * 2.4);
          const right = watershed.distance(centerX + nz * 2.4, centerZ - nx * 2.4);
          escapeSide = Math.sign(left - right + (velocityZ * nx - velocityX * nz) * 0.8) || 1;
        }

        // Choose a shared route around the pointer that has room for the school.
        const lateral = (0.42 + 0.38 * smooth(1.0, 4.5, gap)) * escapeSide;
        const turn = away + lateral;
        const preferredX = Math.cos(turn), preferredZ = Math.sin(turn);
        let best = -Infinity;
        let nextX = preferredX, nextZ = preferredZ;
        for (const [cos, sin] of detours) {
          const x = preferredX * cos - preferredZ * sin;
          const z = preferredX * sin + preferredZ * cos;
          const near = watershed.distance(centerX + x * 1.45, centerZ + z * 1.45);
          const far = watershed.distance(centerX + x * 2.80, centerZ + z * 2.80);
          const room = Math.min(near, far);
          const score = 1.30 * cos + (x * nx + z * nz) * 0.92
            + Math.min(compactRadius + 0.65, room) * 1.15
            + (x * escapeX + z * escapeZ) * schoolAlarm * 0.53;
          if (score <= best) continue;
          best = score;
          nextX = x;
          nextZ = z;
        }
        const blend = schoolAlarm < 0.07 ? 1 : 1 - Math.exp(-dt * 13);
        escapeX += (nextX - escapeX) * blend;
        escapeZ += (nextZ - escapeZ) * blend;
      }
    } else {
      lastPointerX = lastPointerZ = undefined;
      leadX = leadZ = 0;
    }
    schoolAlarm = Math.max(threat, schoolAlarm * Math.exp(-dt * 4.0));

    // Read the same positions and velocities for the whole steering pass.
    for (const f of fish) {
      let pullX = 0, pullZ = 0, matchX = 0, matchZ = 0;
      let pushX = 0, pushZ = 0, neighbors = 0;
      for (const other of fish) {
        if (other === f) continue;
        const dx = other.x - f.x;
        const dz = other.z - f.z;
        const squared = dx * dx + dz * dz;
        if (squared >= SIGHT * SIGHT) continue;
        neighbors++;
        pullX += dx;
        pullZ += dz;
        matchX += other.vx - f.vx;
        matchZ += other.vz - f.vz;
        if (squared < SEPARATION * SEPARATION) {
          const gap = Math.sqrt(squared);
          const strength = 17.0 * (SEPARATION - gap) / Math.max(0.045, gap);
          pushX -= dx * strength;
          pushZ -= dz * strength;
        }
      }

      let avoidX = 0, avoidZ = 0, urgent = 0;
      if (pointer.active) {
        const dx = f.x - pointer.x, dz = f.z - pointer.z;
        const gap = Math.hypot(dx, dz);
        urgent = 1 - smooth(1.20, 3.35, gap);
        const radial = urgent * urgent * 22.0 / Math.max(0.08, gap);
        avoidX = dx * radial;
        avoidZ = dz * radial;
      }

      f.alarm = Math.max(schoolAlarm, urgent);
      const dx = centerX - f.x, dz = centerZ - f.z;
      f.regroup = smooth(compactRadius * 0.84, compactRadius * 1.75, Math.hypot(dx, dz));
      const flockPull = 1 / Math.max(1, neighbors);
      const centerPull = (0.64 + f.regroup * 3.1) * (1 - urgent * 0.78);
      const common = schoolAlarm * 16.2;
      let ax = pushX + flockPull * (pullX * 1.45 * (1 - urgent) + matchX * 3.55)
        + dx * centerPull + escapeX * common + avoidX;
      let az = pushZ + flockPull * (pullZ * 1.45 * (1 - urgent) + matchZ * 3.55)
        + dz * centerPull + escapeZ * common + avoidZ;
      const routePull = (side ? 1.05 : 0.76) * (1 - f.alarm * 0.97);
      const wander = 0.34 * (1 - f.alarm);
      ax += (guideX - f.x) * routePull + Math.cos(time * 0.91 + f.phase) * wander - f.vx * 0.85;
      az += (guideZ - f.z) * routePull + Math.sin(time * 1.03 + f.phase) * wander - f.vz * 0.85;

      const shore = watershed.distance(f.x, f.z);
      if (shore < 2.04) {
        const push = (2.04 - shore) * 30.0;
        ax += (watershed.distance(f.x + 0.15, f.z) - watershed.distance(f.x - 0.15, f.z)) * push;
        az += (watershed.distance(f.x, f.z + 0.15) - watershed.distance(f.x, f.z - 0.15)) * push;
      }
      f.ax = ax - Math.sign(f.x) * Math.max(0, Math.abs(f.x) - limitX) * 7;
      f.az = az - Math.sign(f.z) * Math.max(0, Math.abs(f.z) - limitZ) * 7;
    }

    for (const f of fish) {
      const wantedX = f.vx + f.ax * 0.75;
      const wantedZ = f.vz + f.az * 0.75;
      const delta = Math.atan2(wantedX, wantedZ) - f.heading;
      const shortest = Math.atan2(Math.sin(delta), Math.cos(delta));
      const turn = f.alarm > 0.35 && Math.abs(shortest) > 2.65 ? -escapeSide * Math.abs(shortest) : shortest;
      const limit = 1.55 + Math.max(f.alarm * 2.15, f.regroup * 0.67);
      const rate = Math.hypot(wantedX, wantedZ) > 0.09 ? Math.max(-limit, Math.min(limit, turn * 3.25)) : 0;
      f.turnRate += (rate - f.turnRate) * (1 - Math.exp(-dt * 8));
      f.heading += f.turnRate * dt;
      const x = Math.sin(f.heading), z = Math.cos(f.heading);
      const cap = 1.68 + Math.max(f.alarm * 4.0, f.regroup * 2.14);
      const speed = Math.max(0.43 + f.alarm * 0.45, Math.min(cap, Math.hypot(f.vx, f.vz) + (f.ax * x + f.az * z) * dt));
      f.vx = x * speed;
      f.vz = z * speed;
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      const shore = watershed.distance(f.x, f.z);
      if (shore < BANK_MARGIN) {
        const dx = (watershed.distance(f.x + 0.06, f.z) - watershed.distance(f.x - 0.06, f.z)) / 0.12;
        const dz = (watershed.distance(f.x, f.z + 0.06) - watershed.distance(f.x, f.z - 0.06)) / 0.12;
        const squared = Math.max(0.01, dx * dx + dz * dz);
        const correction = (BANK_MARGIN - shore) / squared;
        f.x += dx * correction;
        f.z += dz * correction;
        const outward = Math.min(0, f.vx * dx + f.vz * dz) / squared;
        f.vx -= dx * outward;
        f.vz -= dz * outward;
      }
      if (pointer.active) keepClear(f, pointer, watershed.distance);
    }
  }

  return { fish, update };
}

export function makeFish(watershed, width, height, clock, atmosphere) {
  const random = randomStream(watershed.seed ^ 276418);
  const area = wetArea(watershed, width, height);
  const capacity = Math.min(50, 7 + Math.round(Math.max(0, area - 48) * 0.113));
  const minimum = Math.max(5, Math.round(capacity * 0.28));
  const count = minimum + Math.floor(random() * (capacity - minimum + 1));
  const twoSchools = count >= 12 && random() < 0.22 + 0.49 * smooth(110, 415, area);
  const routePhase = random() * Math.PI * 2;
  const firstCount = twoSchools ? Math.max(5, Math.min(count - 5, Math.round(count * (0.36 + random() * 0.28)))) : count;
  const schools = [makeSchool(watershed, width, height, firstCount, random, routePhase, twoSchools ? -1 : 0)];
  if (twoSchools) schools.push(makeSchool(watershed, width, height, count - firstCount, random, routePhase + Math.PI, 1));
  const school = new Group();
  school.name = 'fish';
  const geometry = silhouette();
  const swim = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  const stroke = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('swim', swim);
  geometry.setAttribute('stroke', stroke);
  const waterDepth = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('waterDepth', waterDepth);
  const silhouettes = new InstancedMesh(geometry, new ShaderMaterial({
    transparent: true, blending: NoBlending, depthWrite: false, side: DoubleSide, forceSinglePass: true,
    uniforms: { ...atmosphere, time: clock }, vertexShader, fragmentShader
  }), count);
  silhouettes.instanceMatrix.setUsage(DynamicDrawUsage);
  silhouettes.renderOrder = 2.5;
  silhouettes.frustumCulled = false;
  school.add(silhouettes);
  const stamp = new Object3D();
  let time = 0;

  function update(dt, pointer) {
    time += dt;
    let i = 0;
    for (const school of schools) {
      school.update(dt, pointer, time);
      for (const f of school.fish) {
        const depth = 0.165 + 0.039 * Math.sin(time * 1.62 + f.phase);
        stamp.position.set(f.x, -depth, f.z);
        stamp.rotation.y = f.heading;
        stamp.scale.setScalar(f.size);
        stamp.updateMatrix();
        silhouettes.setMatrixAt(i, stamp.matrix);
        waterDepth.setX(i, Math.max(0, -watershed.bed(f.x, f.z)));
        swim.setX(i, swim.getX(i) + dt * (5.3 + Math.hypot(f.vx, f.vz) * 4.0 + f.alarm * 3.5));
        stroke.setX(i, 0.075 + 0.09 * f.alarm);
        i++;
      }
    }
    silhouettes.instanceMatrix.needsUpdate = true;
    swim.needsUpdate = true;
    stroke.needsUpdate = true;
    waterDepth.needsUpdate = true;
  }

  return { school, update };
}
