import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3 } from 'three';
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
  float pulse = time * (0.73 + length(sway.xy) * 0.41) - rise * 3.3;
  float delay = pulse + phase;
  vec2 drift = sway.xy * (0.39 + sin(delay) * 0.19);
  vec2 swell = vec2(0.23 * sin(pulse + anchor.x * 0.69 + anchor.y * 0.4),
    0.18 * cos(pulse * 0.83 + anchor.y * 0.57));
  vec2 flutter = vec2(sin(delay * 1.29), cos(delay * 1.12)) * (0.064 * rise);
  vec2 wind = windDirection * windStrength * (0.25 + sin(windTravel * 1.61 - rise * 1.4 + phase) * 0.14);
  if (wakeActive > 0.5) {
    vec2 slope = texture2D(wake, (anchor - wakeBounds.xy) * wakeBounds.zw).gb;
    wind += slope * (0.72 * wakeFade);
  }
  p.xz += rise * rise * (drift + swell + flutter + wind * exp(min(0.0, p.y) * 1.12));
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
  float sideLight = 0.5 + 0.5 * cos(bladeUv.x * 6.283185 + plant.y * 0.6);
  float colorShift = 0.5 + sin(plant.y) * 0.5;
  vec3 shadow = vec3(0.020, 0.041, 0.060);
  vec3 tip = mix(vec3(0.038, 0.074, 0.105), vec3(0.076, 0.110, 0.138), colorShift);
  vec3 color = mix(shadow, tip, smoothstep(0.10, 1.0, plant.x));
  color *= 0.80 + 0.30 * sideLight + 0.12 * bladeUv.y;
  color = mix(color, vec3(0.023, 0.073, 0.099), smoothstep(0.45, 2.6, depth) * 0.60);
  gl_FragColor = vec4(litScene(color), 1.0);
  #include <colorspace_fragment>
}
`;

export function makeAquaticPlants(watershed, width, height, floorAt, uniforms) {
  const random = randomStream(watershed.seed ^ 729311);
  const positions = [], uvs = [], anchors = [], sways = [], indices = [];
  const patches = [];
  const habitat = watershed.river ? Math.min(width * 0.72, 9) * height
    : watershed.pond ? Math.min(width * 0.41, 9) * 22 : width * height;
  const count = Math.min(27, Math.max(8, Math.round(habitat * 0.068)));

  const tangent = new Vector3(), sideways = new Vector3(), radial = new Vector3();
  const step = new Vector3();
  function tube(steps, root, path, thickness) {
    const first = positions.length / 3;
    const sides = 9;
    const stride = sides + 1;
    for (let row = 0; row <= steps; row++) {
      const t = row / steps;
      const [x, y, z] = path(t);
      tangent.set(...path(Math.min(1, t + 0.016))).sub(step.set(...path(Math.max(0, t - 0.016))));
      tangent.normalize();
      sideways.set(tangent.y, -tangent.x, 0).normalize();
      radial.crossVectors(tangent, sideways);
      const tip = Math.max(0, (t - 0.85) / 0.15);
      const bulb = 0.36 + 0.64 * Math.sin(Math.PI * t * 0.82) ** 0.73;
      const radius = thickness * bulb * Math.sqrt(Math.max(0, 1 - tip * tip));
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
    if (bank < 1.06 || (bank > 4.4 && random() < 0.29)) continue;
    if (patches.some(p => Math.hypot(x - p.x, z - p.z) < 1.59)) continue;
    patches.push({ x, z });

    const stemCount = 2 + Math.floor(random() * 3);
    const turn = random() * Math.PI * 2;
    for (let i = 0; i < stemCount; i++) {
      const angle = turn + i * Math.PI * 2 / stemCount + (random() - 0.5) * 0.53;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const spread = 0.05 + random() * 0.34;
      const rx = x + dx * spread, rz = z + dz * spread;
      const ground = floorAt(rx, rz) - 0.038;
      if (ground > -0.70) continue;
      const height = (-ground - 0.19) * (0.72 + random() * 0.27);
      const lean = (0.39 + random() * 0.44) * Math.min(1.27, 0.64 + height * 0.34);
      const twist = 0.16 + random() * 0.26;
      const width = 0.073 + random() * 0.046;
      const root = { x: rx, z: rz, current: watershed.current(rx, rz), phase: turn + i * 0.58 };

      function stem(t) {
        const bend = lean * (t ** 1.7 + Math.sin(t * Math.PI * 1.53) * 0.17 * t);
        const curl = Math.sin(t * 7.0 + i * 0.72) * (0.35 + t * 0.65) * t * twist;
        return [rx + dx * bend - dz * curl, ground + height * t, rz + dz * bend + dx * curl];
      }

      tube(25, root, stem, width);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('anchor', new Float32BufferAttribute(anchors, 2));
  geometry.setAttribute('sway', new Float32BufferAttribute(sways, 4));
  geometry.setIndex(indices);
  const plants = new Mesh(geometry, new ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: DoubleSide }));
  plants.name = 'submerged-plants';
  plants.frustumCulled = false;
  return plants;
}
