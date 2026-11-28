import { installArrivalCloud } from './arrivalCloud';

const DIVE = 500;
const OPEN = 850;
const CLOSE = 530;
const SETTLE = 1210;
const BREATH_PERIOD = 9.6;

export function mountArrival(scene, app, controls) {
  const curtain = document.getElementById('cloud-transition');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = scene.camera.clone();
  const retreat = camera.position.clone().normalize();
  const drawCloud = installArrivalCloud(scene.$postfx, scene.seed);
  let openedAt = null, closingAt = null, breathTime = 0;
  let settled = false, reloadQueued = false;
  let opening = 0;

  function viewAt(now, deltaTime) {
    const elapsed = openedAt === null ? 0 : Math.max(0, now - openedAt);
    opening = closingAt === null
      ? Math.min(1, elapsed / OPEN)
      : 1 - Math.min(1, Math.max(0, now - closingAt) / CLOSE);
    if (reducedMotion.matches) opening = closingAt === null ? 1 : 0;
    drawCloud(opening * opening * (3 - 2 * opening), reducedMotion.matches ? 0 : now * 0.001);

    if (reducedMotion.matches) {
      breathTime = 0;
      return scene.camera;
    }
    if (settled) {
      if (closingAt === null) breathTime = (breathTime + Math.min(deltaTime, 0.05)) % BREATH_PERIOD;
      const breath = (1 - Math.cos(breathTime * 2 * Math.PI / BREATH_PERIOD)) * 0.5;
      camera.copy(scene.camera, false);
      camera.position.addScaledVector(retreat, -0.36 * breath);
      camera.updateMatrixWorld();

      // Start from the authored framing and gently increase the scale of nearer layers.
      const projection = camera.projectionMatrix.elements;
      const focusDepth = camera.position.length();
      const perspective = 0.0011 * breath;
      const nearW = 1 + (camera.near - focusDepth) * perspective;
      const farW = 1 + (camera.far - focusDepth) * perspective;
      projection[0] *= 1 + 0.011 * breath;
      projection[5] *= 1 + 0.011 * breath;
      projection[10] = -(nearW + farW) / (camera.far - camera.near);
      projection[11] = -perspective;
      projection[14] = camera.near * projection[10] - nearW;
      projection[15] = 1 - focusDepth * perspective;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      return camera;
    }
    if (elapsed >= SETTLE) {
      settled = true;
      return scene.camera;
    }

    let zoom;
    if (elapsed < DIVE) {
      const t = Math.max(0, elapsed / DIVE);
      zoom = 0.79 + 0.29 * t * t * (3 - 2 * t);
    } else {
      const t = (elapsed - DIVE) / (SETTLE - DIVE);
      zoom = 1 + 0.08 * Math.cos(t * Math.PI * 2.9) * (1 - t * t) ** 4.5;
    }
    camera.copy(scene.camera, false);
    camera.position.multiplyScalar(1 + (1 - zoom) * 0.65);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return camera;
  }

  function afterRender(now) {
    if (openedAt === null) {
      openedAt = now;
      curtain.dataset.rendered = '';
    }
    if (closingAt !== null) {
      if (opening === 0 && !reloadQueued) {
        reloadQueued = true;
        requestAnimationFrame(() => window.location.reload());
      }
      return;
    }
    if ((settled || reducedMotion.matches) && !curtain.hidden) {
      settled = true;
      curtain.hidden = true;
      app.inert = controls.inert = false;
    }
  }

  function reload() {
    if (!settled || closingAt !== null) return;
    closingAt = performance.now();
    app.inert = controls.inert = true;
    curtain.hidden = false;
  }

  return { viewAt, afterRender, reload, get interactive() { return settled && closingAt === null; } };
}
