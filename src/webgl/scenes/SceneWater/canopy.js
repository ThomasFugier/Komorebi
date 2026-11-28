import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, Matrix4, Mesh, ShaderMaterial, Vector3 } from 'three';
import { broadLeafShape } from './terrain';
import { randomStream } from './watershed';
import { sceneLight } from './lighting';
import { LEAF_RAIN_DIP, windBend } from './vegetationWind';

const vertexShader = /* glsl */`
  uniform float time;
  uniform float windStrength;
  uniform float windLevel;
  uniform float windTravel;
  uniform vec2 windDirection;
  uniform float blade;
  uniform float rainFlex;
  varying vec2 vUv;
  varying vec3 leafWorld;
  varying vec3 leafNormal;
  ${windBend}

  void main() {
    vUv = uv;
    float flex = uv.y * uv.y;
    vec3 positionOnLeaf = position;
    positionOnLeaf.x += sin(time * 0.65 + uv.y * 4.1 + blade) * 0.026 * flex;
    positionOnLeaf.y += sin(time * 0.72 + uv.y * 2.9 + blade) * 0.041 * flex;
    float gust = windStrength * (0.84 + sin(windTravel * 1.75 + blade * 0.34) * (0.22 + windLevel * 0.20));
    float tilt = leafTilt(gust);
    mat3 model = mat3(modelMatrix);
    vec3 scaleSquared = vec3(dot(model[0], model[0]), dot(model[1], model[1]), dot(model[2], model[2]));
    leafNormal = normalize(tiltWithWind(model * (normal / scaleSquared), tilt));
    leafWorld = modelMatrix[3].xyz + tiltWithWind(model * positionOnLeaf, tilt);
    leafWorld.y -= rainFlex * ${LEAF_RAIN_DIP} * flex;
    gl_Position = projectionMatrix * viewMatrix * vec4(leafWorld, 1.0);
  }
`;

const fragmentShader = /* glsl */`
  ${sceneLight}
  uniform float blade;
  uniform float wetness;
  varying vec2 vUv;
  varying vec3 leafWorld;
  varying vec3 leafNormal;

  void main() {
    float t = vUv.y;
    float side = vUv.x * 2.0 - 1.0;
    float shape = abs(side);
    float broad = smoothstep(0.22, 0.26, t);
    float edge = (1.0 - smoothstep(0.97, 1.0, shape)) * (1.0 - smoothstep(0.982, 1.0, t));
    vec3 normal = normalize(gl_FrontFacing ? leafNormal : -leafNormal);
    vec3 sunward = normalize(sunDirection);
    float diffuse = smoothstep(-0.29, 0.91, dot(normal, sunward));
    float light = sqrt(max(0.0, 1.0 - shape * shape)) * (0.59 + 0.22 * side);
    light *= 0.67 + 0.33 * sin(t * 2.36 + 0.13);
    light = mix(light, diffuse, 0.46 - cloudCover * 0.24);
    vec3 dark = mix(vec3(0.014, 0.049, 0.033), vec3(0.036, 0.092, 0.038), blade);
    vec3 sun = mix(vec3(0.071, 0.23, 0.123), vec3(0.196, 0.34, 0.123), blade);
    vec3 color = mix(dark, sun, broad * light);
    float vein = 1.0 - smoothstep(0.012, 0.052, shape);
    float rib = abs(fract((t - shape * (t * 0.38 - 0.16 + shape * 0.14)) * 8.0 + 0.5) - 0.5);
    float ribs = (1.0 - smoothstep(0.019, 0.105, rib)) * smoothstep(0.26, 0.37, t);
    color += vec3(0.074, 0.103, 0.039) * vein * broad * 0.47
      + vec3(0.052, 0.066, 0.023) * ribs * (1.0 - shape) * 0.24;
    vec3 towardsCamera = normalize(cameraPosition - leafWorld);
    float sheen = pow(max(0.0, dot(normal, normalize(towardsCamera + sunward))), 11.0);
    color += vec3(0.068, 0.102, 0.056) * sheen * broad * (0.85 - cloudCover * 0.52);
    color = mix(color, vec3(0.10, 0.145, 0.066), (1.0 - broad) * 0.75);
    color *= 1.0 - wetness * 0.20;
    float film = wetness * broad * (0.82 + 0.18 * ribs);
    vec3 reflection = wetReflection(normal, film, 0.91, 1.0);
    gl_FragColor = vec4(litScene(color) + reflection, edge * 0.97);
    #include <colorspace_fragment>
  }
`;

const barkVertex = /* glsl */`
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const barkFragment = /* glsl */`
  ${sceneLight}
  uniform float wetness;
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vec3 normal = normalize(vNormal);
    float shade = smoothstep(-0.65, 0.87, dot(normal, normalize(sunDirection)));
    shade = mix(shade, 0.57, cloudCover * 0.57);
    float grain = sin(vUv.x * 45.0 + sin(vUv.y * 17.0 + vUv.x * 11.0) * 0.65);
    float crease = smoothstep(0.65, 0.97, grain) * 0.20;
    vec3 bark = mix(vec3(0.057, 0.032, 0.020), vec3(0.28, 0.155, 0.080), 0.20 + shade * 0.70);
    bark *= 0.92 + 0.13 * sin(vUv.x * 18.9 + vUv.y * 7.0) - crease;
    bark = mix(bark, vec3(0.10, 0.14, 0.060), 0.18 * smoothstep(0.3, 0.95, shade) * (0.5 + 0.5 * grain));
    gl_FragColor = vec4(litScene(bark * (1.0 - wetness * 0.19)), 1.0);
    #include <colorspace_fragment>
  }
`;

function taperedTube(segments, sides, material, order) {
  const count = (segments + 1) * (sides + 1);
  const geometry = new BufferGeometry();
  const positions = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  const normals = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  const uv = [];
  const indices = [];
  for (let row = 0; row <= segments; row++) {
    for (let i = 0; i <= sides; i++) {
      uv.push(i / sides, row / segments);
      if (row === segments || i === sides) continue;
      const a = row * (sides + 1) + i;
      const b = a + sides + 1;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(indices);

  const mesh = new Mesh(geometry, material);
  mesh.name = 'canopy-bough';
  mesh.renderOrder = order;
  mesh.frustumCulled = false;

  const earlier = new Vector3(), later = new Vector3(), point = new Vector3();
  const tangent = new Vector3(), radial = new Vector3(), binormal = new Vector3();
  const outward = new Vector3();
  const rim = Array.from({ length: sides + 1 }, (_, i) => [
    Math.cos(i / sides * Math.PI * 2), Math.sin(i / sides * Math.PI * 2) * 0.87,
  ]);
  function update(path, radius, twist) {
    for (let row = 0; row <= segments; row++) {
      const t = row / segments;
      path(t, point);
      path(Math.max(0, t - 0.018), earlier);
      path(Math.min(1, t + 0.018), later);
      tangent.subVectors(later, earlier).normalize();
      radial.set(-tangent.y, tangent.x, 0).normalize().applyAxisAngle(tangent, twist * t * t);
      binormal.crossVectors(tangent, radial);
      const r = radius * (0.14 + 0.86 * (1 - t) ** 0.82);
      for (let i = 0; i <= sides; i++) {
        const [across, rise] = rim[i];
        const j = row * (sides + 1) + i;
        outward.copy(radial).multiplyScalar(across).addScaledVector(binormal, rise);
        positions.setXYZ(j, point.x + outward.x * r, point.y + outward.y * r, point.z + outward.z * r);
        outward.normalize();
        normals.setXYZ(j, outward.x, outward.y, outward.z);
      }
    }
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  }

  return { mesh, update };
}

export function makeCanopy(seed, camera, width, height, clock, weather) {
  const random = randomStream(seed ^ 135842);
  const group = new Group();
  group.name = 'foreground-canopy';
  group.quaternion.copy(camera.quaternion);
  group.position.copy(camera.localToWorld(new Vector3(0, 0, -6.0)));
  const geometry = broadLeafShape();
  const bark = new ShaderMaterial({
    uniforms: weather, vertexShader: barkVertex, fragmentShader: barkFragment,
    transparent: true, depthTest: false, depthWrite: false
  });
  const side = random() > 0.5 ? 1 : -1;
  const size = Math.min(width, height * 1.37);
  const axes = new Matrix4();
  const forward = new Vector3(), right = new Vector3(), up = new Vector3();
  const reference = new Vector3(0, 0, 1);
  const point = new Vector3(), next = new Vector3();
  const flow = weather.windDirection.value;
  const localWind = new Vector3(flow.x, 0, flow.y).applyQuaternion(camera.quaternion.clone().invert());
  const branches = [];

  function leaf(length, anchor, spread, branch, order) {
    const mesh = new Mesh(geometry, new ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: { ...weather, time: clock, blade: { value: random() }, rainFlex: { value: 0 } },
      side: DoubleSide, transparent: true, depthTest: false, depthWrite: false, forceSinglePass: true
    }));
    mesh.name = 'canopy-leaf';
    mesh.scale.set(length * (0.78 + random() * 0.24), length * 0.59, length);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    group.add(mesh);
    branch.leaves.push({ mesh, anchor, spread, lean: (random() - 0.47) * 0.30 });
  }

  function bough(horizontal, vertical, main) {
    const x = horizontal * width * (0.53 + random() * 0.025);
    const y = vertical * height * (0.37 + random() * 0.068);
    const aim = Math.atan2(-vertical * (0.31 + random() * 0.32), -horizontal);
    const length = Math.min(width * (main ? 0.254 : 0.167), height * (main ? 0.344 : 0.25))
      * (0.92 + random() * 0.17);
    const bow = length * (0.074 + random() * 0.075);
    const mass = main ? 1 : 0.63;
    const radius = Math.min(0.57, (0.21 + length * 0.052) * (main ? 1 : 0.71));
    const branch = { bend: 0, speed: 0, turn: 0, phase: random() * 6.28, leaves: [], twigs: [] };
    const stem = taperedTube(24, 10, bark, 8.8);
    group.add(stem.mesh);
    const dx = Math.cos(aim), dy = Math.sin(aim);
    const sag = length * (main ? 0.105 : 0.077);
    branch.path = (t, out) => {
      const arch = Math.sin(t * Math.PI) * bow;
      const lean = branch.bend * t * t;
      return out.set(x + dx * length * t - dy * arch + localWind.x * lean,
        y + dy * length * t + dx * arch + localWind.y * lean - sag * t * t - lean * 0.13,
        -0.32 - sag * t * t + localWind.z * lean * 0.42);
    };
    branch.stem = stem;
    branch.radius = radius;
    branch.mass = mass;
    branches.push(branch);

    const twigCount = main ? 2 : 1;
    for (let i = 0; i < twigCount; i++) {
      const attach = 0.59 + i * 0.24;
      const angle = aim + (i % 2 ? 1 : -1) * (0.65 + random() * 0.42);
      const lengthTwig = length * (0.31 + random() * 0.12);
      const twig = { leaves: [], stem: taperedTube(13, 8, bark, 8.83 + i * 0.015), origin: new Vector3(),
        radius: radius * 0.43, anchor: attach };
      twig.path = (t, out) => {
        const twist = branch.turn * (0.7 + attach * 0.36);
        const theta = angle + twist;
        const flex = t * t * branch.bend * 0.22;
        return out.set(twig.origin.x + Math.cos(theta) * lengthTwig * t + localWind.x * flex,
          twig.origin.y + Math.sin(theta) * lengthTwig * t - lengthTwig * 0.12 * t * t + localWind.y * flex,
          twig.origin.z - lengthTwig * 0.065 * t * t + twist * t * 0.11);
      };
      leaf(size * (main ? 0.126 : 0.103) * (0.86 + random() * 0.25), 0.55, -0.56, twig, 9.02 + i * 0.024);
      leaf(size * (main ? 0.168 : 0.124) * (0.86 + random() * 0.24), 0.98, 0.32, twig, 9.035 + i * 0.024);
      group.add(twig.stem.mesh);
      branch.twigs.push(twig);
    }
    leaf(size * (main ? 0.196 : 0.148) * (0.90 + random() * 0.18), 0.98, -0.22, branch, 9.13);
    leaf(size * (main ? 0.146 : 0.113), 0.81, 0.72, branch, 9.10);
  }

  function updateLeaves(branch, twist) {
    for (const { mesh, anchor, spread, lean } of branch.leaves) {
      branch.path(anchor, mesh.position);
      branch.path(Math.max(0, anchor - 0.045), point);
      branch.path(Math.min(1, anchor + 0.045), next);
      next.sub(point);
      const angle = Math.atan2(next.y, next.x) + spread + twist * 0.16;
      forward.set(Math.cos(angle), Math.sin(angle), lean + twist * 0.41).normalize();
      right.crossVectors(reference, forward).normalize().applyAxisAngle(forward, twist * 0.73);
      up.crossVectors(forward, right);
      mesh.quaternion.setFromRotationMatrix(axes.makeBasis(right, up, forward));
    }
  }

  function update(dt) {
    const strength = weather.windStrength.value;
    const travel = weather.windTravel.value;
    const storm = weather.windLevel.value;
    for (const branch of branches) {
      if (dt && strength < 0.0001 && Math.abs(branch.bend) + Math.abs(branch.speed) < 0.0001) continue;
      const gust = 0.89 + (0.20 + storm * 0.19) * Math.sin(travel * 1.48 + branch.phase * 0.54);
      const weight = strength * size * (0.034 + branch.mass * 0.014) * (1.13 + storm * 0.26) * gust;
      branch.speed += ((weight - branch.bend) * (9.1 - branch.mass * 1.9) - branch.speed * 3.4) * dt;
      branch.bend += branch.speed * dt;
      branch.turn = branch.bend / Math.max(1, size) * 4.3;
      branch.stem.update(branch.path, branch.radius, branch.turn);
      updateLeaves(branch, branch.turn);
      for (const twig of branch.twigs) {
        branch.path(twig.anchor, twig.origin);
        twig.stem.update(twig.path, twig.radius, branch.turn * 1.25);
        updateLeaves(twig, branch.turn * 1.19);
      }
    }
  }

  bough(side, -1, true);
  bough(-side, 1, false);
  update(0);
  return { group, update };
}
