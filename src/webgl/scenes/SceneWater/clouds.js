import { Group, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4 } from 'three';
import { randomStream } from './watershed';
import { sceneLight } from './lighting';

const SIDES = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const MAX_LOBES = 28;

function cloudBands(random) {
  const side = Math.floor(random() * 4);
  const turn = random() < 0.5 ? -1 : 1;
  const roll = random();
  const corner = [side, turn > 0 ? 0.36 : -1, turn > 0 ? 1 : -0.36];
  const adjacent = (side + turn + 4) % 4;
  const opposite = (side + 2) % 4;
  if (roll < 0.21) {
    return [corner, [adjacent, turn > 0 ? -1 : 0.51, turn > 0 ? -0.51 : 1]];
  }
  if (roll < 0.46) return [[side, -0.81 - random() * 0.19, 0.70 + random() * 0.30]];
  if (roll < 0.76) {
    return [[side, -1, 1], [adjacent, turn > 0 ? -1 : -0.10, turn > 0 ? 0.10 : 1]];
  }
  const bands = [[side, -1, 1], [(side + 1) % 4, -1, 0.45], [(side + 3) % 4, -0.62, 1]];
  if (roll > 0.95) bands.push([opposite, -1, 1]);
  return bands;
}

const vertexShader = /* glsl */`
  uniform float time;
  uniform float seed;
  uniform vec2 localWind;
  uniform float windStrength;
  uniform float windTravel;
  varying vec2 point;
  void main() {
    point = position.xy;
    float wave = sin(time * 0.68 + point.y * 3.4 + point.x * 1.8 + seed);
    float swell = cos(time * 0.49 - point.x * 3.7 + point.y * 1.4 - seed);
    float drift = 1.24 * (1.0 - exp(-windTravel * 0.092));
    float flex = windStrength * (0.49 + 0.32 * sin(windTravel * 1.95 - point.x * 1.8 + seed)
      + 0.16 * swell);
    vec3 displaced = position + vec3(localWind * (drift + flex), wave * swell * 0.14);
    displaced.xy += point * (swell * 0.023 + wave * 0.017);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const fragmentShader = /* glsl */`
  ${sceneLight}
  uniform vec4 lobes[MAX_LOBES];
  uniform int lobeCount;
  uniform vec2 screenAspect;
  uniform float veil;
  varying vec2 point;

  float blendEdge(float a, float b) {
    float blend = max(0.14 - abs(a - b), 0.0) / 0.14;
    return min(a, b) - blend * blend * 0.035;
  }

  float cloud(vec2 p) {
    float d = 3.0;
    for (int i = 0; i < MAX_LOBES; i++) {
      if (i >= lobeCount) break;
      vec4 lobe = lobes[i];
      vec2 q = (p - lobe.xy) / lobe.zw;
      d = blendEdge(d, (length(q) - 1.0) * min(lobe.z, lobe.w));
    }
    return d;
  }

  void main() {
    float weatherOpacity = smoothstep(0.045, 0.87, cloudCover);
    if (weatherOpacity <= 0.0) discard;
    vec2 p = point * screenAspect;
    float distanceToEdge = cloud(p);
    float pixel = max(0.003, fwidth(distanceToEdge) * 0.62);
    float alpha = 1.0 - smoothstep(-pixel, pixel + 0.005, distanceToEdge);
    float opacity = alpha * weatherOpacity * mix(veil, 1.0, smoothstep(0.88, 1.0, cloudCover));
    if (opacity <= 0.0) discard;

    float thickness = smoothstep(0.0, 0.47, -distanceToEdge);
    float crown = 1.0 - smoothstep(-0.32, 0.18, cloud(p + vec2(0.14, -0.18)));
    float height = smoothstep(-0.72, 0.69, dot(point, vec2(-0.53, 0.85)));
    vec3 shade = mix(vec3(0.43, 0.51, 0.72), vec3(0.64, 0.64, 0.83), height);
    vec3 light = mix(vec3(0.76, 0.76, 0.88), vec3(0.99, 0.93, 0.91), height);
    float volume = 0.22 + 0.42 * thickness + 0.24 * crown + 0.12 * height;
    vec3 pearl = mix(shade, light, volume);
    pearl *= mix(vec3(1.0), vec3(0.72, 0.79, 0.91), cloudCover);
    gl_FragColor = vec4(litScene(pearl), opacity);
    #include <colorspace_fragment>
  }
`;

export function makeClouds(seed, camera, width, height, clock, weather) {
  const group = new Group();
  group.name = 'clouds';
  const random = randomStream(seed ^ 1280);
  const bands = cloudBands(random);
  const shorter = Math.min(width, height);
  const aspect = new Vector2(width / shorter, height / shorter);
  const lobes = [];
  const reach = 0.71 + random() * 0.48;
  for (const [edge, from, to] of bands) {
    const [nx, ny] = SIDES[edge];
    const normalSize = nx ? aspect.x : aspect.y;
    const tangentSize = nx ? aspect.y : aspect.x;
    const count = Math.min(7, Math.max(2, Math.round((to - from) * tangentSize / 0.48) + 1));
    const spacing = (to - from) * tangentSize / (count - 1);
    for (let i = 0; i < count; i++) {
      const along = (from + (to - from) * i / (count - 1)) * tangentSize + (random() - 0.5) * 0.14;
      const bank = normalSize + (random() - 0.49) * 0.23;
      const depth = reach * (0.30 + random() * 0.21);
      const length = Math.max(0.27, spacing * 0.63) * (0.90 + random() * 0.29);
      lobes.push(new Vector4(nx * bank + ny * along, ny * bank - nx * along,
        nx ? depth : length, ny ? depth : length));
    }
  }
  const lobeCount = lobes.length;
  while (lobes.length < MAX_LOBES) lobes.push(new Vector4(20, 20, 1, 1));
  const wind = weather.windDirection.value;
  const position = new Vector3(wind.x, 0, wind.y).applyQuaternion(camera.quaternion.clone().invert());
  const mesh = new Mesh(new PlaneGeometry(2.8, 2.8, 34, 34), new ShaderMaterial({
    vertexShader, fragmentShader,
    defines: { MAX_LOBES },
    uniforms: {
      ...weather, time: clock, seed: { value: random() * 14 },
      lobes: { value: lobes }, lobeCount: { value: lobeCount }, screenAspect: { value: aspect },
      localWind: { value: new Vector2(position.x * 2 / width, position.y * 2 / height) },
      veil: { value: 0.66 + random() * 0.34 },
    },
    transparent: true, depthWrite: false, depthTest: false
  }));
  mesh.name = 'cloud-bank';
  mesh.position.copy(camera.localToWorld(position.set(0, 0, -9)));
  mesh.quaternion.copy(camera.quaternion);
  mesh.scale.set(width * 0.5, height * 0.5, 1);
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  group.add(mesh);
  return group;
}
