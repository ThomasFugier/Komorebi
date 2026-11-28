import { BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3 } from 'three';
import { sceneLight } from './lighting';
import { randomStream } from './watershed';

const vertexShader = /* glsl */`
uniform float time;
uniform vec2 windDirection;
uniform float windStrength;
uniform float windTravel;
uniform sampler2D wake;
uniform vec4 wakeBounds;
uniform float wakeActive;
uniform float wakeFade;
attribute vec2 anchor;
attribute vec4 sway;
varying vec2 bladeUv;
varying vec2 plant;
varying float depth;

void main() {
  vec3 p = position;
  float rise = sway.z;
  float phase = sway.w;
  float pulse = time * (0.57 + length(sway.xy) * 0.24) - rise * 2.75;
  float delay = pulse + phase;
  vec2 drift = sway.xy * (0.30 + sin(delay) * 0.10);
  vec2 swell = vec2(sin(pulse + anchor.x * 0.36 + anchor.y * 0.24),
    0.72 * cos(pulse + anchor.y * 0.38 + phase * 0.37)) * 0.18;
  vec2 wind = windDirection * windStrength * (0.18 + sin(windTravel * 1.12 - rise * 1.15 + phase) * 0.11);
  if (wakeActive > 0.5) {
    vec2 slope = texture2D(wake, (anchor - wakeBounds.xy) * wakeBounds.zw).gb;
    wind += slope * (0.54 * wakeFade);
  }
  p.xz += rise * rise * (drift + swell + wind * exp(min(0.0, p.y) * 1.10));
  p.y += rise * rise * 0.033 * sin(delay - 0.61);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  bladeUv = uv;
  plant = vec2(rise, phase);
  depth = -p.y;
}
`;

const fragmentShader = /* glsl */`
${sceneLight}
varying vec2 bladeUv;
varying vec2 plant;
varying float depth;

void main() {
  float roundness = 0.5 + 0.5 * cos(bladeUv.x * 6.283185 + 1.20);
  float colorShift = 0.5 + sin(plant.y) * 0.5;
  vec3 root = vec3(0.044, 0.086, 0.108);
  vec3 tip = mix(vec3(0.056, 0.113, 0.140), vec3(0.069, 0.128, 0.145), colorShift);
  vec3 color = mix(root, tip, smoothstep(0.08, 0.98, plant.x)) * (0.83 + 0.22 * roundness);
  float clearWater = 1.0 - smoothstep(0.73, 2.15, depth);
  float opacity = mix(0.48, 0.84, clearWater) * mix(0.30, 1.0, smoothstep(0.0, 0.36, plant.x));
  gl_FragColor = vec4(litScene(color), opacity);
  #include <colorspace_fragment>
}
`;

export function makeAquaticPlants(watershed, width, height, floorAt, uniforms) {
  const random = randomStream(watershed.seed ^ 729311);
  const positions = [], uvs = [], anchors = [], sways = [], indices = [];
  const patches = [];
  const habitat = watershed.river ? Math.min(width * 0.72, 9) * height
    : watershed.pond ? Math.min(width * 0.41, 9) * 22 : width * height;
  const count = Math.min(14, Math.max(5, Math.round(habitat * 0.037)));

  const tangent = new Vector3(), sideways = new Vector3(), radial = new Vector3();
  const step = new Vector3();
  function tube(steps, root, path, thickness) {
    const first = positions.length / 3;
    const sides = 8;
    const stride = sides + 1;
    for (let row = 0; row <= steps; row++) {
      const t = row / steps;
      const [x, y, z] = path(t);
      tangent.set(...path(Math.min(1, t + 0.021))).sub(step.set(...path(Math.max(0, t - 0.021))));
      tangent.normalize();
      sideways.set(tangent.y, -tangent.x, 0).normalize();
      radial.crossVectors(tangent, sideways);
      const tip = Math.max(0, (t - 0.91) / 0.09);
      const body = (0.54 + 0.46 * Math.min(1, t * 5.0)) * (1.0 - 0.40 * t);
      const radius = thickness * body * Math.sqrt(Math.max(0, 1 - tip * tip));
      for (let side = 0; side <= sides; side++) {
        const u = side / sides;
        const angle = u * Math.PI * 2;
        step.copy(sideways).multiplyScalar(Math.cos(angle) * radius)
          .addScaledVector(radial, Math.sin(angle) * radius * 0.84);
        positions.push(x + step.x, y + step.y, z + step.z);
        uvs.push(u, t);
        anchors.push(root.x, root.z);
        sways.push(root.current.x, root.current.z, t, root.phase);
        if (row === steps || side === sides) continue;
        const a = first + row * stride + side;
        const b = a + stride;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  for (let attempt = 0; attempt < count * 27 && patches.length < count; attempt++) {
    const x = (random() - 0.5) * width * 0.94;
    const z = (random() - 0.5) * height * 0.99;
    const bank = watershed.distance(x, z);
    if (bank < 0.77 || bank > 2.85 || (bank > 2.15 && random() < 0.66)) continue;
    if (patches.some(p => Math.hypot(x - p.x, z - p.z) < 2.24)) continue;
    patches.push({ x, z });

    const stemCount = 3 + Math.floor(random() * 2);
    const turn = random() * Math.PI * 2;
    for (let i = 0; i < stemCount; i++) {
      const angle = turn + i * Math.PI * 2 / stemCount + (random() - 0.5) * 0.53;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const spread = 0.06 + random() * 0.21;
      const rx = x + dx * spread, rz = z + dz * spread;
      const ground = floorAt(rx, rz) - 0.038;
      if (ground > -0.56) continue;
      const height = Math.min(1.70, (-ground - 0.21) * (0.64 + random() * 0.36));
      const lean = (0.24 + random() * 0.37) * (0.76 + height * 0.23);
      const twist = 0.12 + random() * 0.20;
      const width = 0.060 + random() * 0.043;
      const root = { x: rx, z: rz, current: watershed.current(rx, rz), phase: turn + i * 0.58 };

      function stem(t) {
        const bend = lean * t ** 1.62;
        const curl = Math.sin(t * 4.65 + i * 0.38) * t * twist;
        return [rx + dx * bend - dz * curl, ground + height * t, rz + dz * bend + dx * curl];
      }

      tube(17, root, stem, width);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('anchor', new Float32BufferAttribute(anchors, 2));
  geometry.setAttribute('sway', new Float32BufferAttribute(sways, 4));
  geometry.setIndex(indices);
  const plants = new Mesh(geometry, new ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false }));
  plants.name = 'submerged-plants';
  plants.renderOrder = 1.4;
  plants.frustumCulled = false;
  return plants;
}
