import {
  DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  Object3D, PlaneGeometry, ShaderMaterial
} from 'three';
import { randomStream } from './watershed';

const vertexShader = /* glsl */`
  attribute float life;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    vUv = uv;
    vLife = life;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const dropVertex = /* glsl */`
  uniform float cameraHeight;
  attribute float life;
  varying vec2 vUv;
  varying float vLife;

  float perspective(float y) {
    return 1.0 / (1.0 - clamp(y / cameraHeight, 0.0, 0.953) * 0.94);
  }

  void main() {
    vUv = uv;
    vec3 drop = instanceMatrix[3].xyz;
    float height = max(0.0, drop.y);
    float front = perspective(height);
    float back = perspective(height + instanceMatrix[1].y);
    vec4 landing = projectionMatrix * modelViewMatrix * vec4(drop.x, 0.0, drop.z, 1.0);
    vec4 depth = projectionMatrix * modelViewMatrix * vec4(drop, 1.0);
    vec2 head = landing.xy * (front / depth.w);
    vec3 lastDrop = drop + instanceMatrix[1].xyz;
    vec4 previous = projectionMatrix * modelViewMatrix * vec4(lastDrop.x, 0.0, lastDrop.z, 1.0);
    vec4 previousDepth = projectionMatrix * modelViewMatrix * vec4(lastDrop, 1.0);
    vec2 tail = previous.xy * (back / previousDepth.w);
    float aspect = projectionMatrix[1][1] / projectionMatrix[0][0];
    vec2 metric = vec2(aspect, 1.0);
    tail.y += 0.0055 * front * (1.0 - smoothstep(0.027, 0.16, length(landing.xy * metric)));
    vec2 along = (tail - head) * metric;
    vec2 across = vec2(-along.y, along.x) / max(0.000001, length(along));
    vec2 center = mix(head, tail, uv.y);
    center += across / metric * position.x * instanceMatrix[0].x * projectionMatrix[1][1] * min(front, 1.8) / depth.w;
    gl_Position = vec4(center, depth.z / depth.w, 1.0);
    vLife = life * (1.0 - smoothstep(cameraHeight * 0.77, cameraHeight * 0.99, height));
  }
`;

const dropShader = /* glsl */`
  uniform float intensity;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    float y = vUv.y;
    float taper = mix(0.49, 0.085, y);
    float edge = 1.0 - smoothstep(taper * 0.38, taper, abs(vUv.x - 0.5));
    float trail = smoothstep(0.0, 0.064, y) * pow(1.0 - y, 1.18);
    float glint = smoothstep(0.0, 0.052, y) * (1.0 - smoothstep(0.09, 0.27, y));
    gl_FragColor = vec4(0.86, 0.96, 1.0, min(0.94, edge * (trail * 0.90 + glint * 0.29) * intensity * vLife));
    #include <colorspace_fragment>
  }
`;

const splashShader = /* glsl */`
  uniform float intensity;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float t = vLife;
    float r = length(p);
    float first = 1.0 - smoothstep(0.018, 0.095, abs(r - 0.78));
    float second = (1.0 - smoothstep(0.027, 0.115, abs(r - 0.50))) * smoothstep(0.12, 0.31, t);
    float arc = 0.63 + 0.37 * smoothstep(-0.35, 0.70, p.y + p.x * 0.36);
    float ripple = (first * 0.22 + second * 0.080) * pow(1.0 - t, 1.35) * arc * mix(0.52, 1.0, intensity);
    gl_FragColor = vec4(0.71, 0.96, 0.99, ripple);
    #include <colorspace_fragment>
  }
`;

function particles(geometry, fragmentShader, count, renderOrder, uniforms = {}, vertex = vertexShader) {
  const data = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
  geometry.setAttribute('life', data);
  const mesh = new InstancedMesh(geometry, new ShaderMaterial({
    vertexShader: vertex, fragmentShader, uniforms, side: DoubleSide,
    transparent: true, depthWrite: false, forceSinglePass: true
  }), count);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.count = 0;
  return { mesh, data };
}

export function makeRain(watershed, width, height, cameraHeight, weather, onImpact, onSpray) {
  const group = new Group();
  group.name = 'rain';
  group.visible = false;
  const random = randomStream(watershed.seed ^ 301722);
  const count = Math.min(650, Math.round(143 + width * height * 0.71));
  const intensity = weather.uniforms.rainAmount;
  const drops = particles(new PlaneGeometry(1, 1), dropShader, count, 5,
    { intensity, cameraHeight: { value: cameraHeight } }, dropVertex);
  const splashCount = Math.min(108, Math.ceil(count * 0.38));
  const splashes = particles(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), splashShader, splashCount, 4, { intensity });
  drops.mesh.name = 'rain-streaks';
  splashes.mesh.name = 'rain-splashes';
  group.add(drops.mesh, splashes.mesh);

  const stamp = new Object3D();
  const fall = Array.from({ length: count }, () => ({}));
  const impacts = Array.from({ length: splashCount }, () => ({ age: Infinity, duration: 0 }));
  const cloudBase = cameraHeight + 6;
  let nextImpact = 0;
  let enabled = false;
  let primed = false;

  function spawn(drop, spread) {
    const x = (random() - 0.5) * (width + 2.2);
    const z = (random() - 0.5) * (height + 3.6);
    const floor = Math.max(0, watershed.bed(x, z));
    const startHeight = cloudBase + random() * 7;
    drop.y = spread ? floor + random() * (startHeight - floor) : startHeight;
    drop.speed = 19 + random() * 13;
    drop.drag = 4.05 + random() * 2.10;
    drop.vx = weather.wind.x * drop.drag;
    drop.vz = weather.wind.z * drop.drag;
    // Spawn upwind of the sampled landing point so the whole view stays covered.
    const fallTime = (drop.y - floor) / drop.speed;
    drop.x = x - drop.vx * fallTime;
    drop.z = z - drop.vz * fallTime;
    drop.length = 0.60 + random() ** 1.8 * 1.20;
    drop.width = 0.035 + random() * 0.078;
    drop.light = 0.55 + random() * 0.45;
  }

  function splash(x, z, fallX = 0, fallZ = 0) {
    const impact = impacts[nextImpact];
    nextImpact = (nextImpact + 1) % impacts.length;
    const current = watershed.current(x, z);
    impact.x = x;
    impact.z = z;
    impact.vx = current.x * 0.29 + weather.wind.x * 0.26 + fallX * 0.045;
    impact.vz = current.z * 0.29 + weather.wind.z * 0.26 + fallZ * 0.045;
    impact.age = 0;
    impact.angle = random() * Math.PI * 2;
    impact.radius = 0.24 + random() * 0.28;
    impact.duration = 0.31 + random() * 0.31;
    if (Math.abs(x) < width * 0.5 && Math.abs(z) < height * 0.51) {
      onImpact(x * 2 / width, intensity.value);
      onSpray(x, z, intensity.value, weather.wind.x * 0.26 + fallX * 0.069,
        weather.wind.z * 0.26 + fallZ * 0.069);
    }
  }

  function setEnabled(value) {
    enabled = value;
    if (!value || primed) return;
    for (const drop of fall) spawn(drop, true);
    primed = true;
    group.visible = true;
  }

  function update(dt, intercept) {
    if (!group.visible) return;
    let dropIndex = 0;
    if (intensity.value > 0.014) {
      const gust = 1 - Math.exp(-dt * 5.5);
      for (const drop of fall) {
        drop.vx += (weather.wind.x * drop.drag - drop.vx) * gust;
        drop.vz += (weather.wind.z * drop.drag - drop.vz) * gust;
        const nextY = drop.y - drop.speed * dt;
        const floor = nextY <= 0.72
          ? Math.max(0, watershed.bed(drop.x + drop.vx * dt, drop.z + drop.vz * dt)) : 0;
        const landed = nextY <= floor;
        const travel = landed ? Math.max(0, (drop.y - floor) / drop.speed) : dt;
        const x = drop.x + drop.vx * travel;
        const z = drop.z + drop.vz * travel;
        const y = drop.y - drop.speed * travel;
        const caught = enabled && intercept(drop.x, drop.z, drop.y, x, z, y, drop.speed);
        drop.x = x;
        drop.z = z;
        drop.y = y;
        if (caught || landed) {
          if (!caught && enabled && watershed.distance(x, z) > 0.14) splash(x, z, drop.vx, drop.vz);
          spawn(drop, false);
        }

        stamp.position.set(drop.x, drop.y, drop.z);
        stamp.rotation.set(0, 0, 0);
        stamp.scale.set(drop.width, drop.length, 1);
        stamp.updateMatrix();
        const tailTime = drop.length / drop.speed;
        stamp.matrix.elements[4] = -drop.vx * tailTime;
        stamp.matrix.elements[6] = -drop.vz * tailTime;
        drops.mesh.setMatrixAt(dropIndex, stamp.matrix);
        drops.data.setX(dropIndex++, drop.light);
      }
    }

    let splashIndex = 0;
    for (const impact of impacts) {
      impact.age += dt;
      if (impact.age >= impact.duration) continue;
      impact.x += impact.vx * dt;
      impact.z += impact.vz * dt;
      const t = impact.age / impact.duration;
      const size = 0.08 + impact.radius * (1 - (1 - t) ** 1.8);
      stamp.position.set(impact.x, 0.017, impact.z);
      stamp.rotation.set(0, impact.angle, 0);
      stamp.scale.set(size, 1, size);
      stamp.updateMatrix();
      splashes.mesh.setMatrixAt(splashIndex, stamp.matrix);
      splashes.data.setX(splashIndex++, t);
    }

    drops.mesh.count = dropIndex;
    splashes.mesh.count = splashIndex;
    if (dropIndex) {
      drops.mesh.instanceMatrix.needsUpdate = true;
      drops.data.needsUpdate = true;
    }
    if (splashIndex) {
      splashes.mesh.instanceMatrix.needsUpdate = true;
      splashes.data.needsUpdate = true;
    }
    if (!enabled && !dropIndex && !splashIndex) {
      primed = false;
      group.visible = false;
    }
  }

  return { group, setEnabled, update, splash };
}
