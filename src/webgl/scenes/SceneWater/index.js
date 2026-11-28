import {
  Color, Group, OrthographicCamera, Plane, Ray, Scene, Vector2, Vector3
} from 'three';
import { BIOMES, makeWatershed, seedPads } from './watershed';
import { makeTerrain } from './terrain';
import { makeLeaves } from './leaves';
import { makePadFeedback } from './padFeedback';
import { makeWake } from './wake';
import { makeSplash } from './splash';
import { makeFish } from './fish';
import { makeRain } from './rain';
import { makeLeafRain } from './leafRain';
import { makeSceneAudio } from './sceneAudio';
import { makeClouds } from './clouds';
import { makeCanopy } from './canopy';
import { makeWeather } from './weather';
import { makeLighting } from './lighting';
import { installTiltShift } from './tiltShift';
import { installSunRays } from './sunRays';
import { makeSunShadows } from './sunShadows';
import { makeWindLines } from './windLines';
import { makeAirMotes } from './airMotes';
import { makeFireflies } from './fireflies';
import { padAt, STEP, stepPads } from './physics';

export default class SceneWater extends Scene {
  constructor(biome, seed, weatherOptions, canvas, postfx) {
    super();
    this.$canvas = canvas;
    this.$postfx = postfx;
    this.seed = seed;
    this.biome = BIOMES.includes(biome) ? biome : 'river';
    this.background = new Color(0x92bc70);
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
    this.camera.position.set(0, 31, 11.8);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.view = this.camera;

    this.clock = { value: 0 };
    this.previewMinutes = weatherOptions.previewMinutes ?? null;
    this.previewDay = weatherOptions.previewDay ?? null;
    const now = Date.now();
    this.weather = makeWeather(seed, weatherOptions, now);
    this.lighting = makeLighting(weatherOptions.light, this.$postfx);
    this.tiltShiftTexel = installTiltShift(this.$postfx);
    this.sunShadows = makeSunShadows(this, this.$postfx, this.clock, this.lighting.uniforms,
      this.weather.uniforms.cloudCover, () => this.pointer?.active);
    this.atmosphere = { ...this.weather.uniforms, ...this.lighting.uniforms, ...this.sunShadows.uniforms };
    this.resizeSunRays = installSunRays(this.$postfx, this.clock, this.atmosphere, this.camera);
    this.lighting.update(0, this.weather.uniforms.cloudCover.value, now, true, this.previewMinutes, this.previewDay);
    this.sceneAudio = makeSceneAudio(seed);
    this.onPadContact = (x, speed) => this.sceneAudio.collision(x * 2 / this.width, speed);
    this.accumulator = 0;
    this.simTime = 0;
    this.pointer = { active: false, id: null, x: 0, z: 0, grabbed: null, released: null, overload: 0 };
    this.pointerRay = new Ray();
    this.ndc = new Vector2();
    this.hit = new Vector3();
    this.waterPlane = new Plane(new Vector3(0, 1, 0), -0.062);
    this.bindPointer();
  }

  destroy() {
    this.sunShadows.dispose();
  }

  onWindowResize({ width, height }) {
    if (width <= 0 || height <= 0) return;
    this.tiltShiftTexel.set(1 / width, 1 / height);
    const aspect = width / height;
    const landscape = Math.min(1, Math.max(0, (aspect - 1) / 0.95));
    const worldHeight = Math.max(9.6 / aspect, Math.min(19.5 - 2.75 * landscape, 54 / aspect));
    const worldWidth = worldHeight * aspect;
    this.camera.left = -worldWidth / 2;
    this.camera.right = worldWidth / 2;
    this.camera.top = worldHeight / 2;
    this.camera.bottom = -worldHeight / 2;
    this.camera.updateProjectionMatrix();
    this.resizeSunRays();
    if (!this.world || Math.abs(this.width - worldWidth) > 0.45 || Math.abs(this.height - worldHeight) > 0.45) {
      this.width = worldWidth;
      this.height = worldHeight;
      this.rebuild();
    }
  }

  setPreviewDay(day) {
    this.previewDay = day;
    this.lighting.useClock();
  }

  setPreviewTime(minutes) {
    this.previewMinutes = minutes;
    this.lighting.useClock();
  }

  setBiome(biome) {
    if (this.biome === biome || !BIOMES.includes(biome)) return;
    this.biome = biome;
    if (this.world) this.rebuild();
  }

  rebuild() {
    if (this.world) {
      const disposables = new Set();
      this.world.traverse(object => {
        if (object.geometry) disposables.add(object.geometry);
        if (object.material) disposables.add(object.material);
        if (object.isInstancedMesh) disposables.add(object);
      });
      disposables.forEach(resource => resource.dispose());
      this.remove(this.world);
    }

    this.resetPointer();
    this.sunShadows.resize(this.width, this.height);
    this.wake?.dispose();
    this.world = new Group();
    this.watershed = makeWatershed(this.biome, this.width, this.height, this.seed);
    this.pads = seedPads(this.watershed, this.width, this.height);
    this.leaves = makeLeaves(this.pads, this.atmosphere);
    this.padFeedback = makePadFeedback(this.pads, this.watershed);
    this.wake = makeWake(this.watershed, this.width, this.height);
    this.splash = makeSplash(this.watershed);
    this.fish = makeFish(this.watershed, this.width, this.height, this.clock, this.atmosphere);
    this.windLines = makeWindLines(this.weather, this.seed, this.width, this.height);
    this.airMotes = makeAirMotes(this.seed, this.width, this.height, this.atmosphere);
    this.fireflies = makeFireflies(this.watershed, this.width, this.height,
      this.camera.position.z / this.camera.position.y, this.atmosphere);
    this.rain = makeRain(this.watershed, this.width, this.height, this.camera.position.y, this.weather,
      this.sceneAudio.impact, this.splash.rainImpact);
    this.rain.setEnabled(this.weather.rain);
    this.canopy = makeCanopy(this.seed, this.camera, this.width, this.height, this.clock, this.atmosphere);
    const { terrain, broadLeaves, groundAt } = makeTerrain(this.watershed, this.width, this.height, this.clock,
      this.atmosphere, this.wake.uniforms);
    this.groundAt = groundAt;
    this.leafRain = makeLeafRain(this.camera, this.watershed, broadLeaves, this.canopy.group, this.atmosphere);
    this.world.add(
      terrain,
      this.leafRain.group,
      this.leaves.group,
      this.padFeedback.group,
      this.fish.school,
      this.rain.group,
      this.windLines.mesh,
      this.airMotes.mesh,
      this.fireflies.mesh,
      this.splash.mesh,
      makeClouds(this.seed, this.camera, this.width, this.height, this.clock, this.atmosphere),
      this.canopy.group
    );
    this.add(this.world);
    this.fish.update(0, this.pointer);
    this.leaves.update(this.clock.value, this.weather.wind);
  }

  resetPointer() {
    const { id } = this.pointer;
    Object.assign(this.pointer, { id: null, active: false, grabbed: null, released: null, overload: 0, touch: false });
    if (id !== null && this.$canvas.hasPointerCapture(id)) this.$canvas.releasePointerCapture(id);
    this.updateCursor();
  }

  projectPointer(event) {
    const rect = this.$canvas.getBoundingClientRect();
    this.ndc.set((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2);
    this.unprojectPointer();
  }

  unprojectPointer() {
    const ray = this.pointerRay;
    ray.origin.set(this.ndc.x, this.ndc.y, -1).unproject(this.view);
    ray.direction.set(this.ndc.x, this.ndc.y, 1).unproject(this.view).sub(ray.origin).normalize();
    if (!ray.intersectPlane(this.waterPlane, this.hit)) return;
    this.pointer.x = this.hit.x;
    this.pointer.z = this.hit.z;
  }

  updateCursor() {
    const p = this.pointer;
    this.$canvas.style.cursor = p.grabbed ? 'grabbing'
      : p.active && this.pads && padAt(this.pads, p.x, p.z, !p.touch) ? 'grab' : '';
  }

  bindPointer() {
    const canvas = this.$canvas;
    const p = this.pointer;
    canvas.addEventListener('pointermove', event => {
      if (p.id !== null ? p.id !== event.pointerId : event.pointerType === 'touch') return;
      const wasActive = p.active;
      const oldX = p.x, oldZ = p.z;
      const dt = (event.timeStamp - p.lastMoveTime) * 0.001;
      p.lastMoveTime = event.timeStamp;
      this.projectPointer(event);
      if (wasActive && this.wake.sweep(oldX, oldZ, p.x, p.z, p.grabbed ? 1.16 : 1)) {
        this.sceneAudio.stroke(p.x * 2 / this.width, Math.hypot(p.x - oldX, p.z - oldZ), p.grabbed);
        if (dt > 0) this.splash.sweep(oldX, oldZ, p.x, p.z, dt);
      }
      p.active = true;
      if (p.id === null && p.released && Math.hypot(p.x - p.releaseX, p.z - p.releaseZ) > 0.35) {
        p.released = null;
      }
      this.updateCursor();
    });
    canvas.addEventListener('pointerdown', event => {
      if (p.id !== null || !event.isPrimary || event.button !== 0) return;
      this.projectPointer(event);
      p.active = true;
      p.id = event.pointerId;
      p.lastMoveTime = event.timeStamp;
      p.touch = event.pointerType === 'touch';
      p.overload = 0;
      p.nextPulse = 0;
      p.released = null;
      p.grabbed = padAt(this.pads, p.x, p.z, !p.touch);
      canvas.setPointerCapture(p.id);
      if (p.grabbed) {
        const dx = p.grabbed.x - p.x, dz = p.grabbed.z - p.z;
        const distance = Math.hypot(dx, dz);
        const pickup = distance <= p.grabbed.radius * 1.08 ? 1 : p.grabbed.radius * 0.68 / distance;
        p.offsetX = dx * pickup;
        p.offsetZ = dz * pickup;
        this.sceneAudio.cue('grab', p.x * 2 / this.width);
        this.splash.around(p.grabbed);
      } else if (this.watershed.distance(p.x, p.z) > 0.10) {
        this.sceneAudio.cue('tap', p.x * 2 / this.width);
        this.splash.burst(p.x, p.z, 0.45);
      }
      this.updateCursor();
    });
    canvas.addEventListener('pointerup', event => {
      if (p.id !== event.pointerId) return;
      this.projectPointer(event);
      p.active = event.pointerType !== 'touch' && Math.abs(this.ndc.x) <= 1 && Math.abs(this.ndc.y) <= 1;
      p.id = null;
      if (p.grabbed) {
        const pad = p.grabbed;
        const stretch = Math.hypot(pad.x - pad.homeX, pad.z - pad.homeZ);
        this.sceneAudio.cue('release', pad.x * 2 / this.width, 0.58 + Math.min(0.42, stretch * 0.25));
      }
      p.released = p.grabbed || p.released;
      p.releaseX = p.x;
      p.releaseZ = p.z;
      p.grabbed = null;
      p.overload = 0;
      p.touch = false;
      this.updateCursor();
    });
    const cancel = event => {
      if (p.id === event.pointerId) this.resetPointer();
    };
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    canvas.addEventListener('pointerleave', () => {
      if (p.id === null) this.resetPointer();
    });
    window.addEventListener('blur', () => this.resetPointer());
  }

  onUpdate({ deltaTime, view = this.camera }) {
    if (!this.world) return;
    this.view = view;
    if (this.pointer.active) this.unprojectPointer();
    const dt = Math.min(deltaTime, 0.05);
    this.clock.value += dt;
    const now = Date.now();
    this.weather.update(dt, now);
    this.rain.setEnabled(this.weather.rain);
    this.lighting.update(dt, this.weather.uniforms.cloudCover.value, now, false, this.previewMinutes, this.previewDay);
    this.windLines.update(dt);
    this.airMotes.update(dt);
    this.fireflies.update(dt, this.pointer);
    this.canopy.update(dt);
    this.accumulator += dt;
    const held = this.pointer.grabbed;
    while (this.accumulator >= STEP) {
      this.simTime += STEP;
      stepPads(this.pads, this.pointer, this.watershed.distance, this.watershed.current, this.simTime, this.weather.wind, this.onPadContact);
      this.accumulator -= STEP;
    }
    if (held && !this.pointer.grabbed) this.sceneAudio.cue('snap', held.x * 2 / this.width);
    if (held && this.pointer.touch) {
      if (!this.pointer.grabbed) navigator.vibrate?.([24, 20, 13]);
      else if (held.tension > 0.48 && this.clock.value >= this.pointer.nextPulse) {
        navigator.vibrate?.(Math.round(6 + held.tension * 10));
        this.pointer.nextPulse = this.clock.value + 0.16 - held.tension * 0.065;
      }
    }
    this.wake.update(dt);
    this.splash.update(dt);
    this.fish.update(dt, this.pointer);
    const { rainAmount, windStrength } = this.weather.uniforms;
    const pad = this.pointer.grabbed;
    this.sceneAudio.update(dt, rainAmount.value, windStrength.value, pad?.tension ?? 0,
      pad ? pad.x * 2 / this.width : 0);
    this.leafRain.update(dt, this.clock.value, this.weather.rain, this.groundAt, this.rain.splash, view);
    this.rain.update(dt, this.leafRain.intercept);
    this.leaves.update(this.clock.value, this.weather.wind);
    this.padFeedback.update(this.pointer.grabbed, dt);
    this.updateCursor();
  }
}
