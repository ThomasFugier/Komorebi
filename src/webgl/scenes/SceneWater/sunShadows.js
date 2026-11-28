import {
  DepthTexture, LessEqualCompare, LinearFilter, Matrix4, MeshDepthMaterial, OrthographicCamera, UnsignedIntType, Vector2, Vector3,
  WebGLRenderTarget
} from 'three';

const SHADOW_SIZE = 1536;
const CASTERS = 1;

export const shadowLight = /* glsl */`
uniform highp sampler2DShadow sunDepth;
uniform mat4 sunProjection;
uniform vec2 shadowTexel;

float sunVisibility(vec3 worldPosition, vec3 normal) {
  if (sunPower < 0.035) return 1.0;
  vec3 p = (sunProjection * vec4(worldPosition, 1.0)).xyz * 0.5 + 0.5;
  vec2 footprint = fwidth(p.xy) / shadowTexel;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
  float cosine = clamp(dot(normal, normalize(sunDirection)), 0.0, 1.0);
  float depth = p.z - (0.00054 + 0.0021 * (1.0 - cosine));
  // Include the shadow texels covered by a screen pixel.
  float radius = mix(1.25, 3.65, cloudCover);
  vec2 stepUV = shadowTexel * (radius + min(footprint * 0.48, 1.7));
  vec2 dx = vec2(stepUV.x, 0.0);
  vec2 dy = vec2(0.0, stepUV.y);
  float lit = 4.0 * texture(sunDepth, vec3(p.xy, depth))
    + 2.0 * (texture(sunDepth, vec3(p.xy + dx, depth))
           + texture(sunDepth, vec3(p.xy - dx, depth))
           + texture(sunDepth, vec3(p.xy + dy, depth))
           + texture(sunDepth, vec3(p.xy - dy, depth)))
    + texture(sunDepth, vec3(p.xy + dx + dy, depth))
    + texture(sunDepth, vec3(p.xy + dx - dy, depth))
    + texture(sunDepth, vec3(p.xy - dx + dy, depth))
    + texture(sunDepth, vec3(p.xy - dx - dy, depth));
  float contrast = 0.76 * sunPower * mix(1.0, 0.56, cloudCover);
  return 1.0 - (1.0 - lit / 16.0) * contrast;
}
`;

export function castSunShadow(mesh) {
  mesh.layers.enable(CASTERS);
  return mesh;
}

export function makeSunShadows(scene, postfx, clock, lighting, cloudCover, isInteracting) {
  const renderer = postfx.renderer;
  const size = Math.min(SHADOW_SIZE, renderer.capabilities.maxTextureSize);
  const depth = new DepthTexture(size, size, UnsignedIntType);
  depth.minFilter = depth.magFilter = LinearFilter;
  depth.compareFunction = LessEqualCompare;
  const target = new WebGLRenderTarget(size, size, { depthTexture: depth });
  const camera = new OrthographicCamera(-1, 1, 1, -1, 1, 103);
  camera.layers.set(CASTERS);
  camera.up.set(0, 0, -1);
  const material = new MeshDepthMaterial({ colorWrite: false });
  const project = new Matrix4();
  const direction = new Vector3();
  const uniforms = {
    sunDepth: { value: depth },
    sunProjection: { value: project },
    shadowTexel: { value: new Vector2(1 / size, 1 / size) },
  };
  const previousRender = postfx.render;
  let ready = false, drawnAt = -Infinity, lastSource;

  const render = (view, viewCamera) => {
    // The depth sampler must be complete even when no light is casting shadows.
    if (view === scene && ready) renderer.initRenderTarget(target);
    const fromSun = lighting.sunPower.value >= 0.035;
    const source = fromSun ? lighting.sunDirection : lighting.moonDirection;
    const power = fromSun ? lighting.sunPower.value
      : (cloudCover.value < 0.42 ? lighting.moonPower.value * lighting.starlight.value : 0);
    const refreshRate = fromSun ? (isInteracting() ? 40 : 32) : 8 + power * 6;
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
