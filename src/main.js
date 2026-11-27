import { SRGBColorSpace, WebGLRenderer } from 'three';
import PostFX from './core/webgl/modules/PostFX';
import SceneWater from './webgl/scenes/SceneWater';
import { BIOMES } from './webgl/scenes/SceneWater/watershed';
import { mountSettings } from './settings';
import { mountMenuCloud } from './menuCloud';
import { fetchSolarCoordinates } from './solar';

const params = new URLSearchParams(window.location.search);
const requestedBiome = params.get('biome');
const biomeHistory = 'nenuphars:last-biome';
const seed = crypto.getRandomValues(new Uint32Array(1))[0];
const booleanOption = name => params.get(name) === '1' ? true : params.get(name) === '0' ? false : undefined;

function pickBiome() {
  if (BIOMES.includes(requestedBiome)) return requestedBiome;
  let previous;
  try { previous = sessionStorage.getItem(biomeHistory); } catch {}
  const choices = BIOMES.filter(biome => biome !== previous);
  return choices[seed % choices.length];
}

function rememberBiome(biome) {
  try { sessionStorage.setItem(biomeHistory, biome); } catch {}
}

const app = document.getElementById('app');
const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = SRGBColorSpace;
app.appendChild(renderer.domElement);
const postfx = new PostFX(renderer, { bloom: false, exposure: 0.84, saturation: 1.02, vignette: 0.17, antialias: 4 });
const biome = pickBiome();
rememberBiome(biome);
const scene = new SceneWater(biome, seed, {
  rain: booleanOption('rain'), wind: booleanOption('wind') ?? params.get('wind'),
  weather: params.get('weather'), light: params.get('light'),
}, renderer.domElement, postfx);

const toggleSound = mountSettings(scene);
fetchSolarCoordinates().then(coordinates => {
  if (coordinates) scene.lighting.setLocation(coordinates);
});
const drawMenuCloud = mountMenuCloud(document.getElementById('menu-cloud'));
const unlockAudio = scene.sceneAudio.unlock;
window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
  if (event.key.toLowerCase() === 'm') toggleSound();
  const choice = { '1': 'river', '2': 'lake', '3': 'pond' }[event.key];
  if (choice) {
    unlockAudio();
    scene.setBiome(choice);
    rememberBiome(choice);
  }
});

function resize() {
  const width = app.clientWidth, height = app.clientHeight;
  if (!width || !height) return;
  renderer.setSize(width, height);
  postfx.setSize(width, height);
  scene.onWindowResize({ width, height });
}
window.addEventListener('resize', resize);
resize();

let lastFrame;
renderer.setAnimationLoop(now => {
  const deltaTime = lastFrame === undefined ? 0 : (now - lastFrame) * 0.001;
  lastFrame = now;
  scene.onUpdate({ deltaTime });
  postfx.render(scene, scene.camera);
  drawMenuCloud(now);
});
