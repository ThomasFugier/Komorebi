const DIVE = 500;
const SETTLE = 1210;

export function mountArrival(scene, app, controls) {
  const curtain = document.getElementById('cloud-transition');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = scene.camera.clone();
  let openedAt = null;
  let settled = false, reloading = false;

  function viewAt(now) {
    if (settled || reducedMotion.matches) return scene.camera;
    const elapsed = openedAt === null ? 0 : now - openedAt;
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

  function afterRender() {
    if (openedAt === null) {
      openedAt = performance.now();
      curtain.dataset.stage = 'leaving';
    }
    if (settled || reducedMotion.matches) {
      settled = true;
      if (reloading || curtain.hasAttribute('hidden')) return;
      curtain.setAttribute('hidden', '');
      app.inert = controls.inert = false;
    }
  }

  function reload() {
    if (!settled || reloading) return;
    reloading = true;
    app.inert = controls.inert = true;
    curtain.removeAttribute('hidden');
    curtain.getBoundingClientRect();
    curtain.dataset.stage = 'returning';
    const finish = () => window.location.reload();
    if (reducedMotion.matches) {
      requestAnimationFrame(() => requestAnimationFrame(finish));
    } else {
      const finishAfterClouds = event => {
        if (event.propertyName !== 'transform' || !event.target.classList.contains('arrival-bank')) return;
        clearTimeout(fallback);
        curtain.removeEventListener('transitionend', finishAfterClouds);
        finish();
      };
      const fallback = setTimeout(finish, 620);
      curtain.addEventListener('transitionend', finishAfterClouds);
    }
  }

  return { viewAt, afterRender, reload, get interactive() { return settled && !reloading; } };
}
