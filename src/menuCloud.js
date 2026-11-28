import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector4, WebGLRenderer } from 'three';
import { cloudContour, cloudWave } from './webgl/scenes/SceneWater/cloudShape';

const outlines = {
  dock: [
    [-84, 43, 43, 33], [-53, 49, 51, 34], [-5, 52, 54, 35], [49, 49, 52, 34],
    [83, 44, 44, 33], [-42, 30, 62, 23], [42, 30, 62, 23], [0, 39, 76, 33],
  ],
  time: [
    [-94, 70, 45, 48], [-63, 91, 56, 43], [-7, 100, 65, 43], [56, 95, 56, 43],
    [94, 68, 46, 49], [-54, 37, 64, 29], [53, 37, 66, 30], [0, 58, 83, 52],
  ],
  weather: [
    [-99, 80, 42, 47], [-67, 105, 55, 39], [-9, 109, 66, 43], [58, 108, 61, 39],
    [95, 80, 46, 49], [-56, 46, 63, 35], [53, 45, 66, 35], [0, 72, 89, 58],
  ],
};
const shapes = Object.fromEntries(Object.entries(outlines)
  .map(([mode, lobes]) => [mode, lobes.map(lobe => new Vector4(...lobe))]));
const LOBES = shapes.dock.length;

export function mountMenuCloud(canvas) {
  let renderer;
  try { renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false }); } catch { return () => {}; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  renderer.setSize(320, 170, false);
  const controls = canvas.parentElement;

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  camera.position.z = 1;
  const material = new ShaderMaterial({
    defines: { LOBES },
    uniforms: {
      time: { value: 0 },
      lobes: { value: shapes.dock.map(lobe => lobe.clone()) },
    },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      ${cloudWave}
      uniform float time;
      varying vec2 point;
      void main() {
        point = vec2(position.x * 160.0, (position.y + 1.0) * 85.0);
        vec2 swell = cloudSwell(point * 0.016, time, 1.2);
        vec2 displaced = position.xy + vec2(swell.x * 0.006, swell.y * 0.012);
        gl_Position = vec4(displaced, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${cloudContour}
      uniform vec4 lobes[LOBES];
      varying vec2 point;

      float cloud(vec2 p) {
        float d = 1000.0;
        for (int i = 0; i < LOBES; i++) d = blendCloudEdge(d, cloudLobe(p, lobes[i]), 11.0);
        return d;
      }

      void main() {
        float edge = cloud(point);
        float alpha = 1.0 - smoothstep(-1.5, 4.0, edge);
        float depth = smoothstep(-0.8, 25.0, -edge);
        float lit = 1.0 - smoothstep(-12.0, 4.6, cloud(point - vec2(-5.0, 13.0)));
        vec3 shade = vec3(0.51, 0.64, 0.75);
        vec3 light = vec3(0.98, 0.98, 0.96);
        vec3 color = mix(shade, light, min(1.0, 0.23 + 0.54 * depth + 0.23 * lit));
        gl_FragColor = vec4(color, alpha * 0.97);
        #include <colorspace_fragment>
      }
    `,
  });
  scene.add(new Mesh(new PlaneGeometry(2, 2, 26, 12), material));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const lobes = material.uniforms.lobes.value;
  const difference = new Vector4();
  let lastFrame = 0;
  let mode = 'dock', changing = false;

  function draw(now) {
    const next = controls.dataset.cloud || 'dock';
    if (mode !== next) {
      mode = next;
      changing = true;
    } else if (!changing && (reducedMotion.matches || now - lastFrame < 1000 / 18)) {
      return;
    }

    if (changing) {
      const amount = reducedMotion.matches ? 1 : 1 - Math.exp(-Math.max(16, now - lastFrame) / 64);
      changing = false;
      for (const [i, lobe] of lobes.entries()) {
        const target = shapes[mode][i];
        lobe.lerp(target, amount);
        if (difference.subVectors(lobe, target).lengthSq() > 0.04) changing = true;
        else lobe.copy(target);
      }
    }
    lastFrame = now;
    material.uniforms.time.value = reducedMotion.matches ? 0 : now * 0.001;
    renderer.render(scene, camera);
  }

  renderer.render(scene, camera);
  controls.classList.add('has-cloud');
  return draw;
}
