import { cloudPearl, cloudWave } from './webgl/scenes/SceneWater/cloudShape';

const arrivalCloud = /* glsl */`
  uniform float uArrivalOpening, uArrivalTime, uArrivalSeed;
  ${cloudWave}
  ${cloudPearl}

  vec2 arrivalGradient(vec2 cell) {
    return fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453) * 2.0 - 1.0;
  }

  float arrivalNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 local = fract(p);
    vec2 fade = local * local * local * (local * (local * 6.0 - 15.0) + 10.0);
    return mix(
      mix(dot(arrivalGradient(cell), local),
          dot(arrivalGradient(cell + vec2(1, 0)), local - vec2(1, 0)), fade.x),
      mix(dot(arrivalGradient(cell + vec2(0, 1)), local - vec2(0, 1)),
          dot(arrivalGradient(cell + vec2(1, 1)), local - vec2(1, 1)), fade.x),
      fade.y
    );
  }

  vec3 cloudReveal(vec3 scene, vec2 uv) {
    if (uArrivalOpening >= 1.0) return scene;

    vec2 target = vec2(textureSize(tMap, 0));
    vec2 aspect = target / min(target.x, target.y);
    vec2 p = (uv - 0.5) * aspect;
    float distance = length(p);
    float seed = uArrivalSeed;
    vec2 direction = p / max(distance, 0.001);
    vec2 swell = cloudSwell(direction, uArrivalTime, seed);
    vec2 drift = vec2(seed, -seed * 0.71) + swell * 0.23;
    float roundness = arrivalNoise(direction * 1.65 + drift) * 0.18
      + arrivalNoise(direction * 3.25 - drift) * 0.024;
    float radius = mix(-0.16, length(aspect * 0.5) + 0.19, uArrivalOpening);
    float rim = distance - radius + roundness;
    float edge = max(0.005, fwidth(distance) * 1.2);
    float alpha = smoothstep(-edge - 0.023, edge, rim);
    if (alpha <= 0.0) return scene;

    float thickness = smoothstep(-0.02, 0.25, rim);
    vec2 body = p * 2.8 + vec2(seed * 0.45, seed * 0.29) + uArrivalTime * vec2(0.035, -0.02);
    float raised = arrivalNoise(body) * 0.72 + arrivalNoise(body * 1.83 - 7.1) * 0.28;
    float crown = smoothstep(-0.25, 0.30, raised + thickness * 0.13);
    float height = smoothstep(-0.85, 0.7, dot(uv * 2.0 - 1.0, vec2(-0.52, 0.80)));
    return mix(scene, pearlCloud(thickness, crown, height), alpha);
  }
`;

export function installArrivalCloud(postfx, seed) {
  const material = postfx.compositeMat;
  const opening = { value: 0 };
  const time = { value: 0 };
  material.uniforms.uArrivalOpening = opening;
  material.uniforms.uArrivalTime = time;
  material.uniforms.uArrivalSeed = { value: (seed % 8191) / 113 };
  material.fragmentShader = material.fragmentShader
    .replace('void main()', arrivalCloud + '\nvoid main()')
    .replace('c = max(c, 0.);', 'c = max(cloudReveal(c, vUv), 0.);');
  material.needsUpdate = true;
  return (progress, now) => {
    opening.value = progress;
    time.value = now;
  };
}
