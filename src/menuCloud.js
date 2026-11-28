import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector4, WebGLRenderer } from 'three';
import { cloudContour, cloudWave } from './webgl/scenes/SceneWater/cloudShape';

const CLOUD_WIDTH = 440;
const CLOUD_HEIGHT = 210;
const outlines = {
  dock: [
    [-145, 53, 51, 34], [-98, 66, 54, 42], [-31, 75, 51, 48], [38, 68, 58, 47],
    [99, 64, 55, 40], [146, 52, 51, 38], [-69, 47, 102, 33], [68, 47, 107, 35],
  ],
  time: [
    [-151, 74, 51, 58], [-107, 110, 65, 55], [-45, 124, 74, 60], [27, 129, 80, 64],
    [98, 113, 71, 61], [150, 82, 56, 56], [-77, 57, 110, 44], [70, 55, 112, 46],
  ],
  weather: [
    [-154, 80, 54, 57], [-110, 115, 65, 56], [-45, 132, 75, 56], [31, 124, 80, 57],
    [104, 115, 70, 63], [152, 80, 56, 59], [-76, 57, 112, 46], [76, 55, 113, 45],
  ],
};
const shapes = Object.fromEntries(Object.entries(outlines)
  .map(([mode, lobes]) => [mode, lobes.map(lobe => new Vector4(...lobe))]));
const LOBES = shapes.dock.length;

export function mountMenuCloud(canvas) {
  let renderer;
  try { renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false }); } catch { return () => {}; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  renderer.setSize(CLOUD_WIDTH, CLOUD_HEIGHT, false);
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
        point = vec2(position.x * ${CLOUD_WIDTH / 2}.0, (position.y + 1.0) * ${CLOUD_HEIGHT / 2}.0);
        vec2 swell = cloudSwell(point * 0.016, time, 1.2);
        vec2 displaced = position.xy + vec2(swell.x * 0.005, swell.y * 0.010);
        gl_Position = vec4(displaced, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      ${cloudContour}
      uniform vec4 lobes[LOBES];
      varying vec2 point;

      float cloud(vec2 p) {
        float d = 1000.0;
        for (int i = 0; i < LOBES; i++) d = blendCloudEdge(d, cloudLobe(p, lobes[i]), 13.0);
        return d;
      }

      void main() {
        float edge = cloud(point);
        float feather = max(1.2, fwidth(edge));
        float alpha = 1.0 - smoothstep(-feather, feather + 1.9, edge);
        float depth = smoothstep(-2.0, 37.0, -edge);
        float lightFacing = smoothstep(-15.0, 13.0, cloud(point + vec2(-6.0, 15.0)) - edge);
        float crown = 1.0 - smoothstep(-20.0, 30.0, cloud(point - vec2(0.0, 19.0)));
        vec3 shade = mix(vec3(0.47, 0.60, 0.74), vec3(0.71, 0.77, 0.85), lightFacing);
        vec3 light = vec3(0.98, 0.96, 0.91);
        vec3 color = mix(shade, light, 0.20 + 0.54 * depth + 0.17 * crown + 0.09 * lightFacing);
        gl_FragColor = vec4(color, alpha * 0.98);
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
