import {
  DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4,
  MeshBasicMaterial, Object3D, SphereGeometry, Vector3
} from 'three';
import { randomStream } from './watershed';

const CAPACITY = 64;
const PROBES = [[0.5, 0.63], [0.5, 1], [0.14, 0.63], [0.5, 0.82]];

export function makeLeafRain(camera, watershed, bankLeaves, canopy, weather) {
  const random = randomStream(watershed.seed ^ 73931);
  const group = new Group();
  group.name = 'leaf-rain';
  const geometry = new SphereGeometry(1, 8, 5);
  function beads(name, order, depthTest) {
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial({
      color: 0xe8f8ff, transparent: true, opacity: 0.94, depthTest, depthWrite: false
    }), CAPACITY);
    mesh.name = name;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    group.add(mesh);
    return mesh;
  }
  const bankBeads = beads('bank-leaf-drips', 6.15, true);
  const canopyBeads = beads('canopy-leaf-drips', 9.20, false);
  const flexes = new InstancedBufferAttribute(new Float32Array(bankLeaves.count), 1).setUsage(DynamicDrawUsage);
  bankLeaves.geometry.setAttribute('rainFlex', flexes);
  const targets = [];
  const position = bankLeaves.geometry.getAttribute('position');
  const uv = bankLeaves.geometry.getAttribute('uv');
  const probes = PROBES.map(([u, v]) => {
    let best = Infinity, index = 0;
    for (let i = 0; i < uv.count; i++) {
      const error = (uv.getX(i) - u) ** 2 + (uv.getY(i) - v) ** 2;
      if (error < best) { best = error; index = i; }
    }
    return { at: new Vector3().fromBufferAttribute(position, index), u: uv.getX(index), v: uv.getY(index) };
  });

  function register(matrix, flex, top, blade = 0) {
    targets.push({
      matrix, flex, top, blade, value: 0, speed: 0, cooldown: 0, load: random() * 0.37,
      bead: -1, dropSize: 0, root: new Vector3(), center: new Vector3(), tip: new Vector3(),
      side: new Vector3(), mid: new Vector3(), screen: new Vector3()
    });
  }

  for (let i = 0; i < bankLeaves.count; i++) {
    const matrix = new Matrix4();
    bankLeaves.getMatrixAt(i, matrix);
    register(matrix, value => flexes.setX(i, value), false);
  }
  canopy.traverse(mesh => {
    if (mesh.name !== 'canopy-leaf') return;
    const { rainFlex, blade } = mesh.material.uniforms;
    register(mesh.matrixWorld, value => { rainFlex.value = value; }, true, blade.value);
  });
  const falling = [];
  const projection = new Matrix4();
  const point = new Vector3(), tip = new Vector3(), side = new Vector3(), segmentEnd = new Vector3();
  const stamp = new Object3D();
  const axis = weather.windDirection.value;
  let lastTime = 0, tallestLeaf = 0;

  function sample(target, probe, out) {
    const t = probe.v, flex = t * t;
    const { value, blade } = target;
    const wind = weather.windStrength.value, travel = weather.windTravel.value;
    const storm = weather.windLevel.value;
    out.copy(probe.at);
    out.z -= value * 0.19 * flex;
    if (target.top) {
      out.x += Math.sin(lastTime * 0.65 + t * 4.1 + blade) * 0.026 * flex;
      out.y += Math.sin(lastTime * 0.72 + t * 2.9 + blade) * 0.041 * flex;
      out.applyMatrix4(target.matrix);
      const gust = wind * (0.84 + Math.sin(travel * 1.75 + blade * 0.34) * (0.22 + storm * 0.20));
      out.x += axis.x * gust * flex * 0.56;
      out.z += axis.y * gust * flex * 0.56;
    } else {
      out.applyMatrix4(target.matrix);
      const phase = (target.root.x * axis.x + target.root.z * axis.y) * 0.63 - travel * 1.91;
      const pressure = wind * (0.85 + (0.19 + storm * 0.20) * Math.sin(phase)
        + storm * 0.12 * Math.sin(phase * 1.63 + 1.7));
      out.x += axis.x * pressure * 0.72 * flex;
      out.z += axis.y * pressure * 0.72 * flex;
      out.y -= pressure * (0.18 + (probe.u - 0.5) * Math.sin(phase * 2.9 + t * 2.6) * (0.26 + storm * 0.16)) * flex;
    }
    out.y -= value * 0.32 * flex;
  }

  function intercept(fromX, fromZ, fromY, toX, toZ, toY, velocity) {
    if (fromY <= toY || toY > tallestLeaf) return false;
    point.set(fromX, 0, fromZ).applyMatrix4(projection);
    segmentEnd.set(toX, 0, toZ).applyMatrix4(projection);
    const inverseFall = 1 / (fromY - toY);
    let hit, highest = toY;
    for (const target of targets) {
      const y = target.center.y;
      if (!target.inView || y < highest || y > fromY || target.cooldown > 0) continue;
      const perspective = 1 / (1 - Math.min(0.953, y / camera.position.y) * 0.94);
      const t = (fromY - y) * inverseFall;
      const dx = (point.x + (segmentEnd.x - point.x) * t) * perspective - target.screen.x;
      const dy = (point.y + (segmentEnd.y - point.y) * t) * perspective - target.screen.y;
      const along = (dx * target.by - dy * target.bx) * target.inverse;
      const across = (target.ax * dy - target.ay * dx) * target.inverse;
      if (along * along + across * across > 0.77) continue;
      hit = target;
      highest = y;
    }
    if (!hit) return false;
    hit.cooldown = 0.28 + random() * 0.24;
    hit.speed = Math.min(5.4, 2.2 + velocity * 0.095);
    if (hit.bead < 0) {
      hit.load += 0.44 + random() * 0.52;
      if (hit.load >= 0.98) {
        hit.load = 0;
        hit.bead = 0;
        hit.dropSize = 0.032 + random() * 0.022;
      }
    }
    return true;
  }

  function stampBead(mesh, x, y, z, radius, stretch) {
    if (mesh.count >= CAPACITY) return;
    stamp.position.set(x, y, z);
    stamp.scale.set(radius, radius * stretch, radius);
    stamp.updateMatrix();
    mesh.setMatrixAt(mesh.count++, stamp.matrix);
  }

  function update(dt, time, active, groundAt, splash) {
    lastTime = time;
    bankBeads.count = canopyBeads.count = 0;
    tallestLeaf = 0;
    if (active) {
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      canopy.updateWorldMatrix(true, true);
    }
    let flexChanged = false;
    for (const target of targets) {
      target.cooldown = Math.max(0, target.cooldown - dt);
      if (Math.abs(target.value) + Math.abs(target.speed) > 0.002) {
        target.speed += (-74 * target.value - 7.8 * target.speed) * dt;
        target.value += target.speed * dt;
        target.flex(target.value);
        flexChanged ||= !target.top;
      } else if (target.value || target.speed) {
        target.value = target.speed = 0;
        target.flex(0);
        flexChanged ||= !target.top;
      }
      if (!active && target.bead < 0) continue;
      target.root.setFromMatrixPosition(target.matrix);
      sample(target, probes[0], target.center);
      sample(target, probes[1], target.tip);
      if (active) {
        sample(target, probes[2], target.side);
        target.screen.copy(target.center).applyMatrix4(projection);
        tip.copy(target.tip).applyMatrix4(projection).sub(target.screen);
        side.copy(target.side).applyMatrix4(projection).sub(target.screen);
        target.ax = tip.x; target.ay = tip.y;
        target.bx = side.x; target.by = side.y;
        const det = tip.x * side.y - tip.y * side.x;
        target.inView = Math.abs(det) > 0.00009 && Math.abs(target.screen.x) < 1.14 && Math.abs(target.screen.y) < 1.14;
        target.inverse = 1 / det;
        if (target.inView) tallestLeaf = Math.max(tallestLeaf, target.center.y);
      }
      if (target.bead < 0) continue;
      target.bead += dt;
      const beadMesh = target.top ? canopyBeads : bankBeads;
      if (target.bead >= 0.69) {
        target.bead = -1;
        if (falling.length < CAPACITY) falling.push({
          x: target.tip.x, y: target.tip.y - 0.04, z: target.tip.z, vy: -1.1,
          radius: target.dropSize, startY: target.tip.y, top: target.top
        });
      } else {
        const t = Math.min(1, (target.bead / 0.54) ** 1.56);
        sample(target, probes[3], target.mid);
        point.copy(t < 0.5 ? target.center : target.mid)
          .lerp(t < 0.5 ? target.mid : target.tip, t < 0.5 ? t * 2 : t * 2 - 1);
        const radius = target.dropSize * (0.53 + 0.47 * Math.min(1, target.bead * 4.3));
        stampBead(beadMesh, point.x, point.y + (t < 1 ? 0.035 : -0.045), point.z, radius, 1.22);
      }
    }
    if (flexChanged) flexes.needsUpdate = true;
    for (let i = falling.length - 1; i >= 0; i--) {
      const drop = falling[i];
      const drift = weather.windStrength.value * 0.54 * dt;
      drop.x += axis.x * drift;
      drop.z += axis.y * drift;
      drop.y += (drop.vy - 6.6 * dt) * dt;
      drop.vy -= 13.2 * dt;
      if (drop.y <= Math.max(0.05, groundAt(drop.x, drop.z))) {
        if (watershed.distance(drop.x, drop.z) > 0.14) splash(drop.x, drop.z);
        falling.splice(i, 1);
        continue;
      }
      const front = drop.top && drop.startY - drop.y < 1.65;
      stampBead(front ? canopyBeads : bankBeads, drop.x, drop.y, drop.z,
        drop.radius, Math.min(2.8, 1.49 + -drop.vy * 0.11));
    }
    if (bankBeads.count) bankBeads.instanceMatrix.needsUpdate = true;
    if (canopyBeads.count) canopyBeads.instanceMatrix.needsUpdate = true;
  }

  return { group, intercept, update };
}
