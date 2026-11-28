import { AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, ShaderMaterial } from 'three';
import { randomStream } from './watershed';

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const vertexShader = /* glsl */`
  attribute vec2 fireflyData;
  varying vec2 haloPoint;
  varying vec2 light;
  void main() {
    haloPoint = position.xy * 2.0;
    light = fireflyData;
    vec4 view = modelViewMatrix * instanceMatrix[3];
    view.xy += position.xy * instanceMatrix[0].x;
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */`
  uniform float starlight;
  uniform float rainAmount;
  varying vec2 haloPoint;
  varying vec2 light;
  void main() {
    float radius = length(haloPoint);
    float core = 1.0 - smoothstep(0.10, 0.25, radius);
    float halo = exp(-6.3 * radius * radius) * (1.0 - smoothstep(0.64, 1.0, radius));
    vec3 amber = vec3(1.0, 0.84, 0.36);
    vec3 lime = vec3(0.82, 1.0, 0.48);
    vec3 tint = mix(mix(amber, lime, light.y), vec3(1.0, 0.99, 0.78), core * 0.62);
    float visibility = smoothstep(0.06, 0.92, starlight) * (1.0 - rainAmount * 0.88);
    gl_FragColor = vec4(tint, (core * 0.78 + halo * 0.20) * light.x * visibility);
    #include <colorspace_fragment>
  }
`;

function smooth(min, max, value) {
  const t = Math.max(0, Math.min(1, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

export function makeFireflies(watershed, width, height, cameraSlope, uniforms) {
  const random = randomStream(watershed.seed ^ 271365);
  const flocks = [];
  const budget = Math.min(4, 1 + Math.floor(width * height / 235 + random() * 1.8));

  for (let attempt = 0; attempt < 220 && flocks.length < budget; attempt++) {
    const x = (random() - 0.5) * width * 0.84;
    const z = (random() - 0.5) * height * 0.79;
    const bank = watershed.distance(x, z);
    if (bank < 0.40 || bank > 2.9 || flocks.some(flock => Math.hypot(flock.x - x, flock.z - z) < 4.6)) continue;
    const phase = random() * TAU;
    const size = 5 + Math.floor(random() * 4);
    const flies = Array.from({ length: size }, (_, i) => {
      const radius = Math.sqrt(i) * (0.19 + random() * 0.12);
      const angle = phase + i * GOLDEN_ANGLE;
      return {
        x: Math.cos(angle) * radius,
        z: Math.sin(angle) * radius,
        y: (random() - 0.5) * 0.58,
        phase: random() * TAU,
        rhythm: 0.42 + random() * 1.15,
        size: 0.17 + random() * 0.11,
        tone: random(),
        fleeX: 0, fleeZ: 0,
      };
    });
    flocks.push({ x, z, y: 0.83 + random() * 0.52, phase, fleeX: 0, fleeZ: 0, flies });
  }

  const count = flocks.reduce((sum, flock) => sum + flock.flies.length, 0);
  const geometry = new PlaneGeometry(1, 1);
  const light = new InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(DynamicDrawUsage);
  geometry.setAttribute('fireflyData', light);
  const mesh = new InstancedMesh(geometry, new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: AdditiveBlending,
  }), count);
  mesh.name = 'fireflies';
  mesh.renderOrder = 5.3;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);

  const stamp = new Object3D();
  let time = 0;

  function update(dt, pointer) {
    mesh.visible = count > 0 && uniforms.starlight.value > 0.06;
    if (!mesh.visible) return;
    time += dt;
    const ease = 1 - Math.exp(-dt * 8.5);
    let index = 0;

    for (const flock of flocks) {
      const wave = time * 0.66 + flock.phase;
      const homeX = flock.x + Math.sin(wave) * 0.14;
      const homeZ = flock.z + Math.cos(wave * 0.83) * 0.16;
      const dx = homeX - pointer.x;
      const dz = homeZ - pointer.z - (flock.y - 0.062) * cameraSlope;
      const gap = Math.hypot(dx, dz);
      const flight = pointer.active ? (1 - smooth(0.35, 2.12, gap)) * 1.35 : 0;
      const follow = 1 - Math.exp(-dt * (flight > 0.01 ? 5.5 : 2.5));
      const awayX = gap > 0.001 ? dx / gap : Math.cos(flock.phase);
      const awayZ = gap > 0.001 ? dz / gap : Math.sin(flock.phase);
      flock.fleeX += (awayX * flight - flock.fleeX) * follow;
      flock.fleeZ += (awayZ * flight - flock.fleeZ) * follow;

      const spread = 1 + flight * 0.16;
      for (const fly of flock.flies) {
        const flutter = fly.phase + time * fly.rhythm;
        const x = homeX + flock.fleeX + fly.x * spread + Math.sin(flutter) * 0.19;
        const z = homeZ + flock.fleeZ + fly.z * spread + Math.cos(flutter * 0.91) * 0.16;
        const y = flock.y + fly.y + Math.sin(flutter * 1.12) * 0.13;
        const px = x - pointer.x, pz = z - pointer.z - (y - 0.062) * cameraSlope;
        const near = Math.hypot(px, pz);
        const push = pointer.active ? (1 - smooth(0.12, 0.85, near)) * 0.51 : 0;
        const nx = near > 0.001 ? px / near : awayX;
        const nz = near > 0.001 ? pz / near : awayZ;
        fly.fleeX += (nx * push - fly.fleeX) * ease;
        fly.fleeZ += (nz * push - fly.fleeZ) * ease;

        const pulse = 0.5 + 0.5 * Math.sin(time * (1.3 + fly.rhythm) + fly.phase * 4.0);
        stamp.position.set(x + fly.fleeX, y, z + fly.fleeZ);
        stamp.scale.setScalar(fly.size * (0.90 + pulse * 0.22));
        stamp.updateMatrix();
        mesh.setMatrixAt(index, stamp.matrix);
        light.setXY(index++, (0.29 + 0.71 * pulse ** 2.2) * (0.78 + 0.22 * Math.sin(wave + fly.phase) ** 2), fly.tone);
      }
    }
    light.needsUpdate = mesh.instanceMatrix.needsUpdate = true;
  }

  update(0, { x: 0, z: 0, active: false });
  return { mesh, update };
}
