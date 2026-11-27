import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector4, WebGLRenderer } from 'three';
import { cloudContour, cloudWave } from './webgl/scenes/SceneWater/cloudShape';

const lobes = [
  new Vector4(-1.77, -0.02, 0.68, 0.43),
  new Vector4(-1.18, 0.16, 0.81, 0.57),
  new Vector4(-0.29, 0.12, 0.78, 0.64),
  new Vector4(0.57, 0.11, 0.83, 0.60),
  new Vector4(1.38, 0.13, 0.68, 0.54),
  new Vector4(1.81, -0.08, 0.62, 0.40),
  new Vector4(0.02, -0.23, 1.85, 0.50),
];

export function mountMenuCloud(canvas) {
  let renderer;
  try { renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false }); } catch { return () => {}; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(320, 112, false);

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  const material = new ShaderMaterial({
    defines: { LOBES: lobes.length },
    uniforms: { time: { value: 0 }, lobes: { value: lobes } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      ${cloudWave}
      uniform float time;
      varying vec2 point;
      void main() {
        point = position.xy * vec2(2.85, 1.0);
        vec2 swell = cloudSwell(point, time, 1.2);
        vec2 displaced = position.xy + vec2(swell.x * 0.012, swell.y * 0.052);
        gl_Position = vec4(displaced, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${cloudContour}
      uniform vec4 lobes[LOBES];
      varying vec2 point;

      float cloud(vec2 p) {
        float d = 3.0;
        for (int i = 0; i < LOBES; i++) d = blendCloudEdge(d, cloudLobe(p, lobes[i]), 0.22);
        return d;
      }

      void main() {
        float edge = cloud(point);
        float alpha = 1.0 - smoothstep(-0.075, 0.12, edge);
        float depth = smoothstep(-0.03, 0.44, -edge);
        float lit = 1.0 - smoothstep(-0.19, 0.10, cloud(point - vec2(-0.12, 0.25)));
        vec3 shade = vec3(0.43, 0.62, 0.65);
        vec3 light = vec3(0.98, 0.94, 0.86);
        vec3 color = mix(shade, light, min(1.0, 0.23 + 0.54 * depth + 0.23 * lit));
        gl_FragColor = vec4(color, alpha * 0.96);
        #include <colorspace_fragment>
      }
    `,
  });
  scene.add(new Mesh(new PlaneGeometry(2, 2, 26, 12), material));
  renderer.render(scene, camera);
  canvas.parentElement.classList.add('has-cloud');

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let lastFrame = 0;
  return now => {
    if (reducedMotion.matches || now - lastFrame < 1000 / 24) return;
    lastFrame = now;
    material.uniforms.time.value = now * 0.001;
    renderer.render(scene, camera);
  };
}
