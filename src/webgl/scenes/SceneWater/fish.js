import {
  DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  NoBlending, Object3D, ShaderMaterial, Shape, ShapeGeometry
} from 'three';
import { randomStream } from './watershed';

const SIGHT = 3.45;
const SEPARATION = 0.45;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const vertexShader = /* glsl */`
  attribute float swim;
  attribute float stroke;
  varying float vSwim;
  varying vec2 world;
  void main() {
    vec3 p = position;
    p.x += sin(swim + p.z * 4.1) * stroke * smoothstep(0.0, 0.76, -p.z);
    vec4 positionInSchool = instanceMatrix * vec4(p, 1.0);
    vSwim = swim;
    world = (modelMatrix * positionInSchool).xz;
    gl_Position = projectionMatrix * modelViewMatrix * positionInSchool;
  }
`;

const fragmentShader = /* glsl */`
  varying float vSwim;
  varying vec2 world;
  void main() {
    float shimmer = 0.5 + 0.5 * sin(dot(world, vec2(2.7, 3.4)) + vSwim * 0.18);
    vec3 blue = mix(vec3(0.005, 0.022, 0.048), vec3(0.009, 0.039, 0.070), shimmer);
    gl_FragColor = vec4(blue, 1.0);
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

export function makeFish(watershed, width, height) {
  const random = randomStream(watershed.seed ^ 276418);
  const count = Math.min(50, 5 + Math.round(Math.max(0, wetArea(watershed, width, height) - 78) * (0.101 + random() * 0.044)));
  const school = new Group();
  school.name = 'fish';
  const geometry = silhouette();
  const swim = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  const stroke = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('swim', swim);
  geometry.setAttribute('stroke', stroke);
  const silhouettes = new InstancedMesh(geometry, new ShaderMaterial({
    transparent: true, blending: NoBlending, depthWrite: false, side: DoubleSide, forceSinglePass: true,
    vertexShader, fragmentShader
  }), count);
  silhouettes.instanceMatrix.setUsage(DynamicDrawUsage);
  silhouettes.renderOrder = 2.5;
  silhouettes.frustumCulled = false;
  school.add(silhouettes);
  const stamp = new Object3D();
  const fish = Array.from({ length: count }, () => ({
    x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0, heading: 0, turnRate: 0, alarm: 0, detour: 0, regroup: 0,
    phase: random() * Math.PI * 2, size: 0.30 + random() * 0.22
  }));

  const spanX = Math.min(5.8, width * 0.23);
  const spanZ = Math.min(5.8, height * 0.29);
  const limitX = width * 0.46;
  const limitZ = height * 0.45;
  const notice = Math.min(7.6, 4.8 + width * 0.083);
  const clearanceGoal = notice * 0.64;
  const compactRadius = 0.28 + Math.sqrt(count) * 0.137;
  const routePhase = random() * Math.PI * 2;
  let time = 0;
  let initialized = false;

  function update(dt, pointer) {
    time += dt;
    const route = time * 0.26 + routePhase;
    const guideZ = Math.sin(route) * spanZ;
    const guideX = (watershed.river ? watershed.center(guideZ) : 0)
      + Math.cos(route * (watershed.river ? 1 : 2)) * spanX * (watershed.river ? 0.25 : 1);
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

    // Keep a common target even when the school splits beyond local sight.
    let centerX = 0, centerZ = 0;
    for (const f of fish) {
      centerX += f.x;
      centerZ += f.z;
    }
    centerX /= count;
    centerZ /= count;
    if (watershed.distance(centerX, centerZ) < 1.15) {
      centerX = guideX;
      centerZ = guideZ;
    }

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

      let avoidX = 0, avoidZ = 0, threat = 0;
      if (pointer.active) {
        const dx = f.x - pointer.x;
        const dz = f.z - pointer.z;
        const range = Math.hypot(dx, dz);
        const forwardX = Math.sin(f.heading), forwardZ = Math.cos(f.heading);
        const ahead = Math.min(3.2, Math.max(0, -(dx * forwardX + dz * forwardZ)));
        const closest = Math.hypot(dx + ahead * forwardX, dz + ahead * forwardZ);
        const near = 1 - smooth(clearanceGoal * 0.76, notice, range);
        const intercept = (1 - smooth(clearanceGoal * 0.70, clearanceGoal * 1.18, closest))
          * (1 - smooth(notice * 0.73, notice + 1.25, range));
        threat = Math.max(near, intercept);
        if (threat > 0.017) {
          const nx = range > 0.065 ? dx / range : Math.cos(f.phase);
          const nz = range > 0.065 ? dz / range : Math.sin(f.phase);
          const tx = -nz, tz = nx;
          if (!f.detour) {
            const left = watershed.distance(f.x + tx * 1.85, f.z + tz * 1.85);
            const right = watershed.distance(f.x - tx * 1.85, f.z - tz * 1.85);
            const openness = Math.min(1.9, left) - Math.min(1.9, right);
            f.detour = Math.sign(tx * forwardX + tz * forwardZ + openness * 0.74) || 1;
          }
          const retreat = (6.0 + 13.1 * (1 - smooth(0.56, clearanceGoal, range))) * threat;
          const flank = (3.55 + 4.30 * intercept) * threat * f.detour;
          avoidX = nx * retreat + tx * flank;
          avoidZ = nz * retreat + tz * flank;
        }
      }
      f.alarm = Math.max(threat, f.alarm * Math.exp(-dt * 4.8));
      if (f.alarm < 0.065) f.detour = 0;
      const dx = centerX - f.x, dz = centerZ - f.z;
      const safe = (1 - threat) ** 2;
      f.regroup = safe * smooth(compactRadius * 0.72, compactRadius * 1.90, Math.hypot(dx, dz));
      const flockPull = safe / Math.max(1, neighbors);
      const centerPull = safe * 0.43 + f.regroup * 2.85;
      let ax = pushX + flockPull * (pullX * 1.35 + matchX * 2.65) + dx * centerPull + avoidX;
      let az = pushZ + flockPull * (pullZ * 1.35 + matchZ * 2.65) + dz * centerPull + avoidZ;
      const routePull = (neighbors ? 0.69 : 1.12) * (1 - f.alarm * 0.95);
      ax += (guideX - f.x) * routePull + Math.cos(time * 0.91 + f.phase) * 0.50 - f.vx * 0.89;
      az += (guideZ - f.z) * routePull + Math.sin(time * 1.03 + f.phase) * 0.50 - f.vz * 0.89;

      const shore = watershed.distance(f.x, f.z);
      if (shore < 2.04) {
        const push = (2.04 - shore) * 30.0;
        ax += (watershed.distance(f.x + 0.15, f.z) - watershed.distance(f.x - 0.15, f.z)) * push;
        az += (watershed.distance(f.x, f.z + 0.15) - watershed.distance(f.x, f.z - 0.15)) * push;
      }
      f.ax = ax - Math.sign(f.x) * Math.max(0, Math.abs(f.x) - limitX) * 7;
      f.az = az - Math.sign(f.z) * Math.max(0, Math.abs(f.z) - limitZ) * 7;
    }

    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      const wantedX = f.vx + f.ax * 0.75;
      const wantedZ = f.vz + f.az * 0.75;
      const delta = Math.atan2(wantedX, wantedZ) - f.heading;
      const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
      const limit = 1.42 + Math.max(f.alarm * 0.76, f.regroup * 0.39);
      const rate = Math.hypot(wantedX, wantedZ) > 0.09 ? Math.max(-limit, Math.min(limit, turn * 3.25)) : 0;
      f.turnRate += (rate - f.turnRate) * (1 - Math.exp(-dt * 8));
      f.heading += f.turnRate * dt;
      const x = Math.sin(f.heading), z = Math.cos(f.heading);
      const cap = 1.52 + Math.max(f.alarm * 2.15, f.regroup * 1.65);
      const speed = Math.max(0.33, Math.min(cap, Math.hypot(f.vx, f.vz) + (f.ax * x + f.az * z) * dt));
      f.vx = x * speed;
      f.vz = z * speed;
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      const shore = watershed.distance(f.x, f.z);
      if (shore < 0.59) {
        const dx = (watershed.distance(f.x + 0.06, f.z) - watershed.distance(f.x - 0.06, f.z)) / 0.12;
        const dz = (watershed.distance(f.x, f.z + 0.06) - watershed.distance(f.x, f.z - 0.06)) / 0.12;
        const squared = Math.max(0.01, dx * dx + dz * dz);
        const correction = (0.59 - shore) / squared;
        f.x += dx * correction;
        f.z += dz * correction;
        const outward = Math.min(0, f.vx * dx + f.vz * dz) / squared;
        f.vx -= dx * outward;
        f.vz -= dz * outward;
      }
      const depth = 0.165 + 0.039 * Math.sin(time * 1.62 + f.phase);
      stamp.position.set(f.x, -depth, f.z);
      stamp.rotation.y = f.heading;
      stamp.scale.setScalar(f.size);
      stamp.updateMatrix();
      silhouettes.setMatrixAt(i, stamp.matrix);
      swim.setX(i, swim.getX(i) + dt * (5.3 + speed * 4.0 + f.alarm * 3.5));
      stroke.setX(i, 0.075 + 0.09 * f.alarm);
    }
    silhouettes.instanceMatrix.needsUpdate = true;
    swim.needsUpdate = true;
    stroke.needsUpdate = true;
  }

  return { school, update };
}
