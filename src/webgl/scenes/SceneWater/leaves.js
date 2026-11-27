import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, DoubleSide, DynamicDrawUsage, Group,
  InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, ShaderMaterial, Vector3
} from 'three';
import { sceneLight } from './lighting';
import { MAX_SURFACE_RISE } from './wake';
import { castSunShadow, shadowLight } from './sunShadows';

const vertexShader = /* glsl */`
  varying vec2 vUv;
  varying vec3 vNormal;
  #ifdef USE_INSTANCING_COLOR
    attribute float leafSeed;
    varying vec3 vLeaf;
    varying float vSeed;
    varying vec3 vLeafWorld;
  #endif
  void main() {
    vUv = uv;
    vNormal = mat3(modelMatrix * instanceMatrix) * normal;
    #ifdef USE_INSTANCING_COLOR
      vLeaf = instanceColor;
      vSeed = leafSeed;
      vLeafWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const leafShader = /* glsl */`
  ${sceneLight}
  ${shadowLight}
  uniform float wetness;
  varying vec3 vLeafWorld;
  varying vec3 vLeaf;
  varying float vSeed;
  varying vec2 vUv;
  varying vec3 vNormal;

  void main() {
    float r = vUv.y;
    float theta = vUv.x * 5.75 + 0.27;
    vec3 normal = normalize(vNormal);
    vec3 sun = normalize(sunDirection);
    float light = mix(smoothstep(-0.40, 1.0, dot(normal, sun)), 0.68, cloudCover * 0.55);
    float bend = vUv.x * 11.0 + 0.19 * sin(r * 3.15 + theta);
    float vein = abs(fract(bend + 0.5) - 0.5);
    float veins = (1.0 - smoothstep(0.009, 0.065 - 0.026 * r, vein))
      * smoothstep(0.06, 0.31, r) * (1.0 - smoothstep(0.52, 0.94, r));
    float satin = pow(max(0.0, dot(normal, normalize(vec3(-0.29, 1.0, 0.04)))), 21.0);
    vec3 color = vLeaf * mix(vec3(0.56, 0.76, 0.81), vec3(1.1, 1.06, 0.81), light);
    color *= mix(0.61, 1.0, smoothstep(0.0, 0.32, r));
    color += vec3(0.12, 0.15, 0.045) * veins;
    color += vec3(0.12, 0.15, 0.095) * satin * (0.43 + 0.40 * sin(theta + 1.0));
    float rim = smoothstep(0.88, 0.99, r) * (0.34 + 0.66 * light);
    color = mix(color, vec3(0.68, 0.79, 0.31), rim * 0.51);
    vec2 leafPoint = vec2(cos(theta), sin(theta)) * r;
    vec2 dew = leafPoint - vec2(0.26 + vSeed * 0.43, -0.32 + vSeed * 0.18);
    float drop = 1.0 - smoothstep(0.025, 0.048, length(dew));
    float gleam = 1.0 - smoothstep(0.004, 0.023, length(dew + vec2(0.013, 0.014)));
    color = mix(color, color * 0.68 + vec3(0.033, 0.088, 0.084) + gleam * 0.64, drop * step(0.45, vSeed));
    color = mix(color, vLeaf * vec3(0.57, 0.73, 0.58) * (0.64 + light * 0.58), smoothstep(1.0, 1.13, r));
    float sheen = wetSheen(normal, normalize(cameraPosition - vLeafWorld), wetness, 0.84);
    color += skyReflection * sheen * 0.26 * (1.0 - smoothstep(0.92, 1.12, r));
    gl_FragColor = vec4(litScene(color * sunVisibility(vLeafWorld, normal)), 1.0);
    #include <colorspace_fragment>
  }
`;

const shadowShader = /* glsl */`
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float edge = 1.0 - smoothstep(0.52, 1.0, length(p));
    gl_FragColor = vec4(0.016, 0.10, 0.13, edge * 0.22);
    #include <colorspace_fragment>
  }
`;

const contour = [
  [0.155, 0], [0.31, 0.105], [0.60, 0.17], [0.82, 0.25], [0.89, 0.37],
  [0.75, 0.62], [0.47, 0.86], [0.10, 0.99], [-0.28, 0.92], [-0.65, 0.71],
  [-0.91, 0.39], [-0.98, 0.02], [-0.93, -0.33], [-0.70, -0.66], [-0.35, -0.9],
  [0.06, -0.98], [0.45, -0.89], [0.73, -0.68], [0.87, -0.44], [0.90, -0.30],
  [0.78, -0.23], [0.57, -0.16], [0.31, -0.10],
];

function leafGeometry(variant, slices) {
  const outline = new CatmullRomCurve3(contour.map(([x, z]) => new Vector3(x, 0, z)), true);
  const edge = outline.getSpacedPoints(slices);
  const positions = [], uv = [], indices = [];
  const profile = [
    [0, 0, 0], [0.17, 0, 0.17], [0.34, 0, 0.34], [0.54, 0, 0.54], [0.72, 0, 0.72],
    [0.87, 0, 0.87], [0.94, 0, 0.94], [0.976, -0.006, 0.98],
    [0.995, -0.025, 1.02], [1.0, -0.046, 1.08], [0.977, -0.072, 1.14],
  ];
  for (let row = 0; row < profile.length; row++) {
    const [r, bevel, textureR] = profile[row];
    for (let i = 0; i <= slices; i++) {
      const v = edge[i % slices];
      const u = i / slices;
      const t = (i % slices) * Math.PI * 2 / slices;
      const swell = 1 + 0.031 * Math.sin(t * 3 + variant) + 0.020 * Math.sin(t * 5 - variant);
      const height = 0.086 + 0.063 * (1 - r * r) + 0.05 * Math.sin(t * 2 + variant) * r * r;
      positions.push(-0.14 + (v.x + 0.14) * r * swell, height + bevel, v.z * r * (0.94 + variant * 0.025) * swell);
      uv.push(u, textureR);
      if (row > 0 && i < slices) {
        const a = row * (slices + 1) + i;
        const aNext = a + 1;
        const b = a - slices - 1;
        const bNext = b + 1;
        if (row > 1) indices.push(b, bNext, a);
        indices.push(a, bNext, aNext);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal;
  const a = new Vector3(), b = new Vector3();
  for (let row = 1; row < profile.length; row++) {
    const first = row * (slices + 1), last = first + slices;
    a.fromBufferAttribute(normal, first).add(b.fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(first, a.x, a.y, a.z);
    normal.setXYZ(last, a.x, a.y, a.z);
  }
  for (let i = 0; i <= slices; i++) normal.setXYZ(i, 0, 1, 0);
  return geometry;
}

export function makeLeaves(pads, uniforms) {
  const group = new Group();
  group.name = 'lily-pads';
  const palettes = [0x72ac59, 0x94b95d, 0x54986d, 0x73ad76, 0xb9c967].map(color => new Color(color));
  const variantCount = 5;
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader: leafShader, side: DoubleSide });
  const shadow = new InstancedMesh(new PlaneGeometry(2.2, 2.2).rotateX(-Math.PI / 2), new ShaderMaterial({
    vertexShader, fragmentShader: shadowShader, transparent: true, depthWrite: false
  }), pads.length);
  shadow.instanceMatrix.setUsage(DynamicDrawUsage);
  shadow.renderOrder = 3;
  shadow.frustumCulled = false;
  group.add(shadow);
  const stamp = new Object3D();
  const batches = [];
  for (let variant = 0; variant < variantCount; variant++) {
    const entries = [];
    for (let i = variant; i < pads.length; i += variantCount) entries.push({ pad: pads[i], index: i });
    if (!entries.length) continue;
    const geometry = leafGeometry(variant, pads.length > 70 ? 56 : 80);
    geometry.computeBoundingBox();
    const minY = geometry.boundingBox.min.y;
    const vertices = geometry.getAttribute('position');
    let rim = 0;
    for (let i = 0; i < vertices.count; i++) rim = Math.max(rim, Math.hypot(vertices.getX(i), vertices.getZ(i)));
    const seeds = new Float32Array(entries.length);
    geometry.setAttribute('leafSeed', new InstancedBufferAttribute(seeds, 1));
    const mesh = new InstancedMesh(geometry, material, entries.length);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    entries.forEach(({ pad }, i) => {
      const shade = Math.floor(pad.hue * palettes.length);
      seeds[i] = shade * 0.243;
      mesh.setColorAt(i, palettes[shade]);
      pad.pose = new Object3D();
      pad.pose.scale.setScalar(pad.radius);
    });
    group.add(castSunShadow(mesh));
    batches.push({ mesh, entries, minY, rim });
  }

  function update(time, wind) {
    for (const { mesh, entries, minY, rim } of batches) {
      entries.forEach(({ pad, index }, i) => {
        const wave = time * 1.42 + pad.phase;
        const tension = (pad.tension ?? 0) ** 1.45;
        const tremor = Math.sin(time * 88 + pad.phase) * tension;
        const shiver = Math.sin(time * 114 + pad.phase * 0.42) * tension;
        pad.pose.position.set(pad.x + (pad.tugZ ?? 0) * tremor * 0.057,
          0.077 + 0.010 * Math.sin(wave) + 0.012 * shiver, pad.z - (pad.tugX ?? 0) * tremor * 0.057);
        pad.pose.rotation.set(
          0.021 * Math.sin(wave * 0.86) + tremor * 0.034 - wind.z * 0.038 + Math.max(-0.075, Math.min(0.075, -pad.vz * 0.034)),
          pad.angle + pad.turn + shiver * 0.027,
          0.018 * Math.cos(wave) + shiver * 0.029 + wind.x * 0.038 + Math.max(-0.075, Math.min(0.075, pad.vx * 0.034))
        );
        pad.pose.updateMatrix();
        const matrix = pad.pose.matrix.elements;
        const underside = minY * matrix[5] - rim * Math.hypot(matrix[1], matrix[9]);
        const floor = MAX_SURFACE_RISE + 0.012 - underside;
        if (pad.pose.position.y < floor) {
          pad.pose.position.y = floor;
          matrix[13] = floor;
        }
        mesh.setMatrixAt(i, pad.pose.matrix);
        stamp.position.set(pad.x, 0.012, pad.z);
        stamp.scale.set(pad.radius * 1.07, 1, pad.radius * 0.75);
        stamp.updateMatrix();
        shadow.setMatrixAt(index, stamp.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    shadow.instanceMatrix.needsUpdate = true;
  }

  return { group, update };
}
