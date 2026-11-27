import {
  DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  Mesh, PlaneGeometry, ShaderMaterial
} from 'three';

const stemVertex = /* glsl */`
  attribute vec4 tip;
  attribute vec4 root;
  varying vec2 stemUv;
  varying float visibility;
  void main() {
    stemUv = uv;
    visibility = root.w;
    float t = uv.y;
    vec2 offset = root.xz - tip.xz;
    float stretch = length(offset);
    vec2 side = vec2(-offset.y, offset.x) / max(0.001, stretch);
    float bend = min(0.33, stretch * 0.22);
    float curve = sin(t * 3.1415927);
    float reach = t * (1.44 - 0.44 * t);
    vec2 horizontal = tip.xz + reach * offset + side * curve * bend;
    vec2 tangent = offset * (1.44 - 0.88 * t) + side * cos(t * 3.1415927) * bend * 3.1415927;
    vec2 inView = (mat3(viewMatrix) * vec3(tangent.x, root.y - tip.y, tangent.y)).xy;
    vec2 across = vec2(-inView.y, inView.x) / max(length(inView), 0.01);
    vec3 center = vec3(horizontal.x, mix(tip.y, root.y, t), horizontal.y);
    vec4 view = viewMatrix * vec4(center, 1.0);
    view.xy += across * position.x * tip.w * (1.0 - 0.58 * t);
    gl_Position = projectionMatrix * view;
  }
`;

const stemFragment = /* glsl */`
  varying vec2 stemUv;
  varying float visibility;
  void main() {
    float feather = 1.0 - smoothstep(0.54, 1.0, abs(2.0 * stemUv.x - 1.0));
    float depth = 1.0 - smoothstep(0.03, 0.96, stemUv.y);
    vec3 shade = mix(vec3(0.008, 0.052, 0.063), vec3(0.026, 0.13, 0.16), stemUv.y);
    gl_FragColor = vec4(shade, feather * pow(depth, 0.87) * visibility * 0.98);
    #include <colorspace_fragment>
  }
`;

const ringVertex = /* glsl */`
  varying vec2 point;
  void main() {
    point = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ringFragment = /* glsl */`
  uniform float opacity;
  varying vec2 point;
  void main() {
    float radius = length(point);
    float pixel = max(0.003, fwidth(radius));
    float edge = 1.0 - smoothstep(pixel * 0.34, pixel * 1.22, abs(radius - 1.0));
    gl_FragColor = vec4(0.98, 1.0, 0.99, edge * opacity * 0.92);
    #include <colorspace_fragment>
  }
`;

export function makePadFeedback(pads, watershed) {
  const group = new Group();
  group.name = 'pad-feedback';
  const geometry = new PlaneGeometry(2, 1, 1, 22);
  const tips = new InstancedBufferAttribute(new Float32Array(pads.length * 4), 4).setUsage(DynamicDrawUsage);
  const roots = new InstancedBufferAttribute(new Float32Array(pads.length * 4), 4).setUsage(DynamicDrawUsage);
  geometry.setAttribute('tip', tips);
  geometry.setAttribute('root', roots);
  const stems = new InstancedMesh(geometry, new ShaderMaterial({
    vertexShader: stemVertex, fragmentShader: stemFragment,
    side: DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true
  }), pads.length);
  stems.count = 0;
  stems.name = 'pad-stems';
  stems.renderOrder = 2.4;
  stems.frustumCulled = false;

  const opacity = { value: 0 };
  const ring = new Mesh(new PlaneGeometry(2.44, 2.44).rotateX(-Math.PI * 0.5), new ShaderMaterial({
    uniforms: { opacity }, vertexShader: ringVertex, fragmentShader: ringFragment,
    transparent: true, depthWrite: false, depthTest: false
  }));
  ring.name = 'grip-ring';
  ring.renderOrder = 6;
  ring.visible = false;
  group.add(stems, ring);

  const beds = pads.map(pad => Math.min(-0.38, watershed.bed(pad.homeX, pad.homeZ) + 0.03));
  let marked = null;

  function update(grabbed, dt) {
    let count = 0;
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      const distance = Math.hypot(pad.x - pad.homeX, pad.z - pad.homeZ);
      const t = Math.min(1, Math.max(0, (distance - 0.31) / 0.57));
      if (t <= 0) continue;
      const yaw = pad.angle + pad.turn;
      const offset = pad.radius * 0.105;
      const leaf = pad.pose.position;
      tips.setXYZW(count, leaf.x - Math.cos(yaw) * offset, -0.035,
        leaf.z + Math.sin(yaw) * offset, 0.042 + pad.radius * 0.058);
      roots.setXYZW(count, pad.homeX, beds[i], pad.homeZ, t * t * (3 - 2 * t));
      count++;
    }
    stems.count = count;
    if (count > 0) {
      tips.needsUpdate = true;
      roots.needsUpdate = true;
    }

    if (grabbed && grabbed !== marked) {
      marked = grabbed;
      opacity.value = Math.max(0.34, opacity.value);
    }
    opacity.value += ((grabbed ? 1 : 0) - opacity.value) * (1 - Math.exp(-dt * (grabbed ? 27 : 18)));
    ring.visible = Boolean(marked) && opacity.value > 0.025;
    if (ring.visible) {
      const leaf = marked.pose.position;
      ring.position.set(leaf.x, Math.max(0.155, leaf.y + 0.075), leaf.z);
      ring.scale.setScalar(marked.radius * (1.135 + (1 - opacity.value) * 0.10));
    } else {
      marked = null;
    }
  }

  return { group, update };
}
