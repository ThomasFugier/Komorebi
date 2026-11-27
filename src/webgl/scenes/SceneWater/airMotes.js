import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Object3D, PlaneGeometry, ShaderMaterial } from 'three';
import { randomStream } from './watershed';

const vertexShader = /* glsl */`
  attribute vec3 moteStyle;
  varying vec2 shape;
  varying vec2 tone;

  void main() {
    shape = position.xy * 2.0;
    tone = moteStyle.yz;
    float angle = moteStyle.x;
    mat2 rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
    vec4 view = modelViewMatrix * instanceMatrix[3];
    view.xy += rotation * (position.xy * vec2(instanceMatrix[0].x, instanceMatrix[1].y));
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */`
  uniform float sunPower;
  uniform float rainAmount;
  varying vec2 shape;
  varying vec2 tone;

  void main() {
    float edge = 1.0 - smoothstep(0.22, 1.0, length(shape));
    vec3 tint = mix(vec3(0.73, 0.87, 0.83), vec3(0.99, 0.91, 0.66), tone.y);
    float visibility = (0.34 + 0.66 * sunPower) * (1.0 - rainAmount * 0.48);
    gl_FragColor = vec4(tint, edge * tone.x * visibility);
    #include <colorspace_fragment>
  }
`;

export function makeAirMotes(seed, width, height, atmosphere) {
  const random = randomStream(seed ^ 862349);
  const count = Math.min(29, Math.max(15, Math.round(width * height * 0.067)));
  const geometry = new PlaneGeometry(1, 1);
  const style = new InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage);
  geometry.setAttribute('moteStyle', style);
  const mesh = new InstancedMesh(geometry, new ShaderMaterial({
    uniforms: atmosphere, vertexShader, fragmentShader, transparent: true, depthWrite: false
  }), count);
  mesh.name = 'air-motes';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5.1;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);

  const stamp = new Object3D();
  const axis = atmosphere.windDirection.value;
  const halfWidth = width * 0.5 + 1.4;
  const halfHeight = height * 0.58 + 1.2;

  function seedMote(mote, initial) {
    mote.x = (random() * 2 - 1) * halfWidth;
    mote.z = (random() * 2 - 1) * halfHeight;
    mote.altitude = 1.0 + random() * 4.6;
    mote.life = 7.5 + random() * 7.0;
    mote.age = initial ? random() * mote.life : 0;
    mote.phase = random() * Math.PI * 2;
    mote.size = 0.040 + random() ** 1.7 * 0.084;
    mote.speed = 0.39 + random() * 0.34;
    mote.opacity = 0.20 + random() * 0.39;
    mote.tint = random();
    return mote;
  }

  const motes = Array.from({ length: count }, () => seedMote({}, true));
  function update(dt) {
    const wind = atmosphere.windStrength.value;
    for (let i = 0; i < count; i++) {
      const mote = motes[i];
      mote.age += dt;
      if (mote.age >= mote.life) seedMote(mote, false);
      const wave = mote.phase + mote.age * (1.12 + mote.speed);
      const drift = 0.10 + wind * mote.speed;
      const flutter = Math.sin(wave) * 0.085;
      mote.x += (axis.x * drift - axis.y * flutter) * dt;
      mote.z += (axis.y * drift + axis.x * flutter) * dt;
      const fade = Math.min(1, mote.age * 0.8, (mote.life - mote.age) * 0.65);
      const altitude = mote.altitude + Math.sin(wave * 0.72) * 0.18;
      stamp.position.set(mote.x, altitude, mote.z);
      stamp.scale.set(mote.size * (1.25 + Math.min(1, wind) * 0.20), mote.size * 0.82, 1);
      stamp.updateMatrix();
      mesh.setMatrixAt(i, stamp.matrix);
      style.setXYZ(i, Math.sin(wave) * 0.64 - 0.31, fade * mote.opacity, mote.tint);
    }
    style.needsUpdate = mesh.instanceMatrix.needsUpdate = true;
  }

  update(0);
  return { mesh, update };
}
