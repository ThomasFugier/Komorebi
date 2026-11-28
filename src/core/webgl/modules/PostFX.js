import * as THREE from 'three'

// Custom postprocessing, no `postprocessing` dep (~200KB saved).
// Pipeline: scene -> RT -> [brightpass + 2 blur passes at 1/4 res if bloom] -> composite.
// Composite: bloom add + posterize + saturation + contrast + paper wash + vignette. Cheap enough
// for ad webviews.

const QUAD = new THREE.BufferGeometry()
QUAD.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0., 1.); }`

const BRIGHT_FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform float uThreshold; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tMap, vUv).rgb;
    float l = dot(c, vec3(.299, .587, .114));
    gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold + .2, l), 1.);
  }`

const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform vec2 uDirection; varying vec2 vUv;
  void main() {
    vec4 c = texture2D(tMap, vUv) * .227;
    c += (texture2D(tMap, vUv + uDirection * 1.384) + texture2D(tMap, vUv - uDirection * 1.384)) * .316;
    c += (texture2D(tMap, vUv + uDirection * 3.230) + texture2D(tMap, vUv - uDirection * 3.230)) * .070;
    gl_FragColor = c;
  }`

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tMap; uniform sampler2D tBloom;
  uniform float uBloomStrength, uSaturation, uContrast, uVignette, uExposure;
  uniform float uPosterize, uWash;
  uniform bool uToneMapping;
  uniform vec3 uPaper;
  varying vec2 vUv;

  const vec3 LUMA = vec3(.299, .587, .114);

  // ACES filmic (Narkowicz) — scene stays linear HDR until here
  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.);
  }

  // Quantise the SHADING, not the colour: the luminance is stepped and the pixel is rescaled to
  // it, so hue and saturation survive and only the gradient across a surface goes flat. Stepping
  // each channel instead is what turns a cartoon grade into a posterised poster.
  //
  // Band CENTRE, not nearest step: rounding sends everything below half a step to zero, and a
  // dark blue sea lives there — it came out black. And the rescale is clamped, because the same
  // arithmetic run the other way turns a nearly-black pixel into a bright one.
  vec3 posterize(vec3 c, float steps) {
    float l = dot(c, LUMA);
    if (steps < 1. || l <= 0.) return c;

    float band = (floor(l * steps) + .5) / steps;
    return c * clamp(band / l, .6, 1.7);
  }

  void main() {
    vec3 c = texture2D(tMap, vUv).rgb;
    if (uBloomStrength > 0.) c += texture2D(tBloom, vUv).rgb * uBloomStrength;
    c = uToneMapping ? aces(c * uExposure) : c * uExposure;                                                // tone mapping
    c = posterize(c, uPosterize);                                           // flatten the shading
    c = mix(vec3(dot(c, LUMA)), c, uSaturation);                            // saturation
    c = (c - .5) * uContrast + .5;                                          // contrast
    c = mix(c, uPaper, uWash);                                              // wash toward paper
    c *= 1. - smoothstep(.4, 1.4, length(vUv - .5) * 2.) * uVignette;       // vignette
    c = max(c, 0.);
    vec3 srgb = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(vec3(.0031308), c));
    gl_FragColor = vec4(uToneMapping ? pow(c, vec3(1. / 2.2)) : srgb, 1.);               // linear -> sRGB
  }`

export default class PostFX {
  // `posterize` steps of shading (0 = off), `wash` mix toward `paper` (0 = off) — the two dials of
  // a washed-out cartoon grade. Both default to off, so a build that says nothing looks unchanged.
  constructor(renderer, {
    bloom = true, bloomStrength = 0.8, bloomThreshold = 0.7, saturation = 1.1, contrast = 1.05,
    vignette = 0.4, exposure = 1, posterize = 0, wash = 0, paper = 0xfff6e8, toneMapping = true, antialias = 0,
  } = {}) {
    this.renderer = renderer
    this.bloom = bloom

    let samples = 0
    if (antialias > 0) {
      const gl = renderer.getContext()
      try {
        const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)
        samples = Math.max(0, ...Array.from(supported || []).filter((n) => n <= antialias && n <= renderer.capabilities.maxSamples))
      } catch {
        // Keep single-sample rendering when this device cannot multisample the HDR format.
      }
    }
    this.rtScene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples })
    this.rtA = new THREE.WebGLRenderTarget(1, 1)
    this.rtB = new THREE.WebGLRenderTarget(1, 1)

    this.fxCam = new THREE.Camera()
    this.fxScene = new THREE.Scene()
    this.quad = new THREE.Mesh(QUAD)
    this.quad.frustumCulled = false
    this.fxScene.add(this.quad)

    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: BRIGHT_FRAG,
      uniforms: { tMap: { value: null }, uThreshold: { value: bloomThreshold } },
    })
    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: BLUR_FRAG,
      uniforms: { tMap: { value: null }, uDirection: { value: new THREE.Vector2() } },
    })
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tMap: { value: null }, tBloom: { value: null },
        uBloomStrength: { value: bloom ? bloomStrength : 0 },
        uSaturation: { value: saturation }, uContrast: { value: contrast }, uVignette: { value: vignette },
        uExposure: { value: exposure }, uToneMapping: { value: toneMapping },
        uPosterize: { value: posterize }, uWash: { value: wash },
        // sRGB hex in, linear out: the wash is mixed after the tonemap but before the sRGB
        // encode, so the colour has to live in the same space as what it is mixed into.
        uPaper: { value: new THREE.Color(paper).convertSRGBToLinear() },
      },
    })
  }

  setSize(w, h) {
    const pr = this.renderer.getPixelRatio()
    this.rtScene.setSize(w * pr, h * pr)
    this.rtA.setSize((w * pr) / 4, (h * pr) / 4)
    this.rtB.setSize((w * pr) / 4, (h * pr) / 4)
  }

  _pass(material, target) {
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.fxScene, this.fxCam)
  }

  render(scene, camera) {
    const r = this.renderer
    r.setRenderTarget(this.rtScene)
    r.render(scene, camera)

    if (this.bloom) {
      this.brightMat.uniforms.tMap.value = this.rtScene.texture
      this._pass(this.brightMat, this.rtA)
      this.blurMat.uniforms.tMap.value = this.rtA.texture
      this.blurMat.uniforms.uDirection.value.set(1 / this.rtA.width, 0)
      this._pass(this.blurMat, this.rtB)
      this.blurMat.uniforms.tMap.value = this.rtB.texture
      this.blurMat.uniforms.uDirection.value.set(0, 1 / this.rtA.height)
      this._pass(this.blurMat, this.rtA)
    }

    this.compositeMat.uniforms.tMap.value = this.rtScene.texture
    this.compositeMat.uniforms.tBloom.value = this.rtA.texture
    this._pass(this.compositeMat, null)
  }
}
