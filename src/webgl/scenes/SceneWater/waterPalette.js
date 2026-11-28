export const noise = `
float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), w.x),
             mix(hash(i + vec2(0., 1.)), hash(i + 1.), w.x), w.y);
}
float patches(vec2 p) {
  return noise(p) * 0.61 + noise(p * 2.14 + 4.) * 0.26 + noise(p * 5.7) * 0.13;
}
`;

export const waterPalette = /* glsl */`
float waterDapple(vec2 p, float time) {
  return noise(p * 0.23 + vec2(time * 0.018, -time * 0.026));
}

vec3 waterBodyColor(vec2 p, float waterColumn, float dapple) {
  float depth = smoothstep(0.18, 2.54, waterColumn);
  float shelf = smoothstep(0.09, 1.13, waterColumn);
  vec3 shallows = mix(vec3(0.16, 0.46, 0.42), vec3(0.032, 0.23, 0.31), shelf);
  vec3 basin = mix(vec3(0.017, 0.079, 0.155), vec3(0.030, 0.16, 0.23), dapple);
  vec3 color = mix(shallows, basin, depth);
  float shelfLight = smoothstep(0.32, 0.72, patches(p * vec2(0.62, 0.82)));
  float shelfBand = smoothstep(0.21, 0.63, waterColumn) * (1.0 - smoothstep(0.82, 1.76, waterColumn));
  color += vec3(0.019, 0.073, 0.088) * shelfBand * shelfLight * (1.0 - cloudCover * 0.6);
  return color * (0.89 + 0.19 * dapple);
}

vec3 waterCoverTint() {
  return mix(vec3(1.0), vec3(0.73, 0.88, 0.94), cloudCover * 0.69);
}

vec3 waterSkyGlow(vec2 p, float dapple) {
  vec2 towardsSun = normalize(sunDirection.xz + vec2(0.001));
  float crossSun = dot(p, vec2(-towardsSun.y, towardsSun.x));
  float alongSun = dot(p, towardsSun);
  float ribbonGlow = exp(-crossSun * crossSun * 0.087) * smoothstep(-3.4, 7.8, alongSun);
  return skyReflection * skyGlint * ribbonGlow * (0.53 + 0.47 * dapple);
}
`;
