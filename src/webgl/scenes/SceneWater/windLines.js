import {
  DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Object3D,
  PlaneGeometry, ShaderMaterial
} from 'three';
import { randomStream } from './watershed';

const vertexShader = /* glsl */`
  uniform float windTravel;
  attribute vec4 style;
  varying vec2 vUv;
  varying vec2 ink;

  vec2 path(float t) {
    float curl = abs(style.y);
    float direction = sign(style.y);
    float arch = sin(t * 3.14159);
    float wave = sin(t * 5.1 + style.y * 2.3 + windTravel * 1.5) * arch * 0.025;
    if (curl < 1.0) return vec2(t, wave + direction * arch * (0.027 + curl * 0.057));

    // A full turn with a small offset so the two ends of the loop stay distinct.
    float radius = 0.084 + (curl - 1.0) * 0.046;
    vec2 p = vec2(t, 0.0);
    if (t >= 0.32 && t <= 0.80) {
      float progress = (t - 0.32) / 0.48;
      float angle = progress * 6.283185;
      float r = radius * mix(1.0, 0.77, progress);
      p = vec2(0.32 + sin(angle) * r + progress * 0.038,
        direction * ((1.0 - cos(angle)) * r + progress * 0.028));
    } else if (t > 0.80) {
      p = vec2(0.358 + (t - 0.80) * 1.24, direction * 0.028);
    }
    p.y += wave * 0.62;
    return p;
  }

  void main() {
    vUv = uv;
    ink = style.xw;
    float head = mix(0.11, 1.27, style.w);
    float length = 0.35 + 0.42 * sin(style.w * 3.1415927);
    float t = mix(max(0.0, head - length), min(1.0, head), uv.x);
    vec2 p = path(t);
    vec2 tangent = normalize(path(t + 0.003) - path(t - 0.003));
    vec2 normal = vec2(-tangent.y, tangent.x);
    float taper = pow(max(0.0, sin(uv.x * 3.1415927)), 0.52);
    p += normal * (uv.y - 0.5) * style.z * (0.09 + taper * 0.94);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(p.x, 0., p.y, 1.);
  }
`;

const fragmentShader = /* glsl */`
  varying vec2 vUv;
  varying vec2 ink;
  void main() {
    float edge = 1.0 - smoothstep(0.12, 0.50, abs(vUv.y - 0.5));
    float ends = smoothstep(0.0, 0.36, vUv.x) * (1.0 - smoothstep(0.74, 1.0, vUv.x));
    float shimmer = 1.0 - smoothstep(0.06, 0.68, abs(vUv.x - mix(0.48, 0.79, ink.y)));
    gl_FragColor = vec4(0.91, 0.98, 1.0, edge * ends * ink.x * (0.70 + 0.30 * shimmer));
    #include <colorspace_fragment>
  }
`;

export function makeWindLines(weather, seed, width, height) {
  const random = randomStream(seed ^ 91457);
  const count = Math.min(10, 7 + Math.round(width * height / 320));
  const span = Math.min(width, height);
  const geometry = new PlaneGeometry(1, 1, 84, 1);
  const style = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage);
  geometry.setAttribute('style', style);
  const mesh = new InstancedMesh(geometry, new ShaderMaterial({
    uniforms: { windTravel: weather.uniforms.windTravel }, vertexShader, fragmentShader,
    side: DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true
  }), count);
  mesh.name = 'wind-lines';
  mesh.renderOrder = 4.7;
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);

  const particles = Array.from({ length: count }, (_, i) => ({ wait: i * 0.33, age: 0, duration: 0 }));
  const direction = weather.uniforms.windDirection.value;
  const stamp = new Object3D();
  stamp.rotation.y = -Math.atan2(direction.y, direction.x);

  function update(dt) {
    const strength = weather.uniforms.windStrength.value;
    const storm = weather.uniforms.windLevel.value;
    const slots = 4 + Math.round((count - 4) * storm);
    if (strength < 0.045) {
      mesh.count = 0;
      return;
    }
    let visible = 0;
    for (let i = 0; i < count; i++) {
      const particle = particles[i];
      if (!particle.duration) {
        if (i >= slots) continue;
        particle.wait -= dt;
        if (particle.wait > 0) continue;
        const loop = random() < 0.19 + 0.10 * storm;
        particle.length = span * (0.30 + random() * 0.19 + storm * 0.085) * (loop ? 1.24 : 1);
        const upwind = particle.length * 0.46 + span * (0.075 + storm * 0.08);
        particle.x = (random() - 0.5) * width * 0.96 - direction.x * upwind;
        particle.z = (random() - 0.5) * height * 0.86 - direction.y * upwind;
        particle.y = 0.54 + random() * 1.25;
        particle.width = 0.047 + random() * 0.026 + storm * 0.024;
        particle.curl = (random() < 0.40 ? -1 : 1) * (loop ? 1.17 + random() * 0.53 : 0.28 + random() * 0.63);
        particle.age = 0;
        particle.duration = 2.84 + random() * 1.00 - storm * 0.38;
      }
      particle.age += dt * (0.92 + storm * (0.14 + strength * 0.078));
      const t = particle.age / particle.duration;
      if (t >= 1) {
        particle.duration = 0;
        particle.wait = 0.85 + random() * 1.25 - storm * 0.66;
        continue;
      }
      const drift = span * (0.05 + strength * 0.092 + storm * 0.045) * dt;
      particle.x += direction.x * drift;
      particle.z += direction.y * drift;
      const opacity = Math.sin(Math.PI * t) ** 0.90 * Math.min(0.50, 0.095 + strength * (0.32 + storm * 0.055));
      stamp.position.set(particle.x, particle.y, particle.z);
      stamp.scale.set(particle.length, 1, particle.length);
      stamp.updateMatrix();
      mesh.setMatrixAt(visible, stamp.matrix);
      style.setXYZW(visible, opacity, particle.curl, particle.width / particle.length, t);
      visible++;
    }
    mesh.count = visible;
    if (visible) {
      mesh.instanceMatrix.needsUpdate = true;
      style.needsUpdate = true;
    }
  }

  return { mesh, update };
}
