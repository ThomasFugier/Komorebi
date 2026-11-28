import { SRGBColorSpace, WebGLRenderer } from 'three';
import PostFX from './core/webgl/modules/PostFX';
import SceneWater from './webgl/scenes/SceneWater';
import { BIOMES } from './webgl/scenes/SceneWater/watershed';
import { mountSettings, readSettings } from './settings';
import { mountMenuCloud } from './menuCloud';
import { fetchSolarCoordinates } from './solar';
import { mountArrival } from './intro';

const params = new URLSearchParams(window.location.search);
const settings = readSettings();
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
const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = SRGBColorSpace;
app.appendChild(renderer.domElement);
const postfx = new PostFX(renderer, { bloom: false, exposure: 0.84, saturation: 1.02, vignette: 0.17, antialias: 2 });
const biome = pickBiome();
rememberBiome(biome);
const scene = new SceneWater(biome, seed, {
  rain: settings.weather === undefined ? booleanOption('rain') : undefined,
  weather: settings.weather ?? params.get('weather'),
  wind: settings.wind ?? (booleanOption('wind') ?? params.get('wind')),
  light: settings.minutes === undefined && settings.day === undefined ? params.get('light') : null,
  previewMinutes: settings.minutes,
  previewDay: settings.day,
}, renderer.domElement, postfx);

const arrival = mountArrival(scene, app, document.getElementById('scene-controls'));
document.getElementById('refresh-scene').addEventListener('click', arrival.reload);
const toggleSound = mountSettings(scene, settings);
fetchSolarCoordinates().then(coordinates => {
  if (coordinates) scene.lighting.setLocation(coordinates);
});
const drawMenuCloud = mountMenuCloud(document.getElementById('menu-cloud'));
const unlockAudio = scene.sceneAudio.unlock;
window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
window.addEventListener('keydown', event => {
  if (!arrival.interactive || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
  if (event.key.toLowerCase() === 'm') toggleSound();
  const choice = { '1': 'river', '2': 'lake', '3': 'pond' }[event.key];
  if (choice) {
    unlockAudio();
    scene.setBiome(choice);
    rememberBiome(choice);
  }
});

const PIXEL_BUDGET = 1_700_000;
const resolutionSteps = [1, 0.87, 0.74, 0.62];
let width = 0, height = 0, pixelRatio = 0, tier = 0;
let measured = 0, sampleCount = 0, slowFrames = 0, fastWindows = 0;

function resetMeasurement() {
  measured = sampleCount = slowFrames = 0;
}

function sizeRenderTargets() {
  const nativeRatio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(PIXEL_BUDGET / (width * height)));
  const ratio = Math.max(Math.min(0.78, nativeRatio), nativeRatio * resolutionSteps[tier]);
  if (pixelRatio === ratio && renderer.domElement.width === Math.floor(width * ratio)
    && renderer.domElement.height === Math.floor(height * ratio)) return;
  pixelRatio = ratio;
  renderer.setDrawingBufferSize(width, height, ratio);
  postfx.setSize(width, height);
}

function resize() {
  width = app.clientWidth;
  height = app.clientHeight;
  if (!width || !height) return;
  sizeRenderTargets();
  scene.onWindowResize({ width, height });
  resetMeasurement();
  fastWindows = 0;
}

function adaptResolution(dt) {
  if (!width || !height || dt <= 0) return;
  measured += Math.min(dt, 0.2);
  sampleCount++;
  if (dt > 0.024) slowFrames++;
  if (measured < 1.25) return;
  const mean = measured / sampleCount;
  const overloaded = mean > 0.022 && slowFrames > sampleCount * 0.4;
  fastWindows = mean < 0.0185 ? fastWindows + 1 : 0;
  const nextTier = overloaded ? Math.min(resolutionSteps.length - 1, tier + 1)
    : fastWindows >= 3 ? Math.max(0, tier - 1) : tier;
  if (nextTier !== tier) {
    tier = nextTier;
    fastWindows = 0;
    sizeRenderTargets();
  }
  resetMeasurement();
}

window.addEventListener('resize', resize);
resize();

let lastFrame;
let previousView = scene.camera;
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  resetMeasurement();
  fastWindows = 0;
});
renderer.setAnimationLoop(now => {
  const deltaTime = lastFrame === undefined ? 0 : (now - lastFrame) * 0.001;
  lastFrame = now;
  if (arrival.interactive) adaptResolution(deltaTime);
  const view = arrival.viewAt(now, deltaTime);
  scene.onUpdate({ deltaTime, view });
  if (view !== scene.camera || view !== previousView) scene.resizeSunRays(view);
  previousView = view;
  postfx.render(scene, view);
  drawMenuCloud(now);
  arrival.afterRender(now);
});
