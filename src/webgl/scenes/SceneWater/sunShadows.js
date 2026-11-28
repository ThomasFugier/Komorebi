import {
  DepthTexture, LessEqualCompare, LinearFilter, Matrix4, MeshDepthMaterial, OrthographicCamera, UnsignedIntType, Vector2, Vector3,
  WebGLRenderTarget
} from 'three';

const SIZE = 1024;
const CASTERS = 1;

export const shadowLight = /* glsl */`
uniform highp sampler2DShadow sunDepth;
uniform mat4 sunProjection;
uniform vec2 shadowTexel;

float sunVisibility(vec3 worldPosition, vec3 normal) {
  if (sunPower < 0.035) return 1.0;
  vec3 p = (sunProjection * vec4(worldPosition, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
  float cosine = clamp(dot(normal, normalize(sunDirection)), 0.0, 1.0);
  float depth = p.z - (0.00054 + 0.0021 * (1.0 - cosine));
  float radius = mix(1.0, 4.7, cloudCover);
  vec2 dx = vec2(shadowTexel.x * radius, 0.0);
  vec2 dy = vec2(0.0, shadowTexel.y * radius);
  float lit = 2.0 * texture(sunDepth, vec3(p.xy, depth))
    + texture(sunDepth, vec3(p.xy + dx + dy, depth))
    + texture(sunDepth, vec3(p.xy + dx - dy, depth))
    + texture(sunDepth, vec3(p.xy - dx + dy, depth))
    + texture(sunDepth, vec3(p.xy - dx - dy, depth));
  float contrast = 0.76 * sunPower * mix(1.0, 0.56, cloudCover);
  return 1.0 - (1.0 - lit / 6.0) * contrast;
}
`;

export function castSunShadow(mesh) {
  mesh.layers.enable(CASTERS);
  return mesh;
}

export function makeSunShadows(scene, postfx, clock, lighting, cloudCover, isInteracting) {
  const depth = new DepthTexture(SIZE, SIZE, UnsignedIntType);
  depth.minFilter = depth.magFilter = LinearFilter;
  depth.compareFunction = LessEqualCompare;
  const target = new WebGLRenderTarget(SIZE, SIZE, { depthTexture: depth });
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 103);
  camera.layers.set(CASTERS);
  camera.up.set(0, 0, -1);
  const material = new MeshDepthMaterial();
  const project = new Matrix4();
  const direction = new Vector3();
  const uniforms = {
    sunDepth: { value: depth },
    sunProjection: { value: project },
    shadowTexel: { value: new Vector2(0.83 / SIZE, 0.83 / SIZE) },
  };
  const renderer = postfx.renderer;
  const previousRender = postfx.render;
  let ready = false, drawnAt = -Infinity, lastSource;

  const render = (view, viewCamera) => {
    // WebGL validates the shadow sampler even when night lighting skips its lookup.
    if (view === scene && ready) renderer.initRenderTarget(target);
    const fromSun = lighting.sunPower.value >= 0.035;
    const source = fromSun ? lighting.sunDirection : lighting.moonDirection;
    const power = fromSun ? lighting.sunPower.value
      : (cloudCover.value < 0.42 ? lighting.moonPower.value * lighting.starlight.value : 0);
    const refreshRate = 4 + power * 8 + (fromSun && isInteracting() ? 7 : 0);
    if (view === scene && ready && power >= 0.035
      && (source !== lastSource || clock.value - drawnAt >= 1 / refreshRate)) {
      const previousMaterial = scene.overrideMaterial;
      const previousTarget = renderer.getRenderTarget();
      direction.copy(source.value).normalize();
      camera.position.copy(direction).multiplyScalar(49);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      project.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      try {
        scene.overrideMaterial = material;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        drawnAt = clock.value;
        lastSource = source;
      } finally {
        scene.overrideMaterial = previousMaterial;
        renderer.setRenderTarget(previousTarget);
      }
    }
    previousRender.call(postfx, view, viewCamera);
  };
  postfx.render = render;

  function resize(width, height) {
    const span = Math.hypot(width + 5, height + 6) * 0.52;
    camera.left = camera.bottom = -span;
    camera.right = camera.top = span;
    camera.updateProjectionMatrix();
    ready = true;
    drawnAt = -Infinity;
  }

  function dispose() {
    ready = false;
    if (postfx.render === render) postfx.render = previousRender;
    material.dispose();
    target.dispose();
  }

  return { uniforms, resize, dispose };
}
