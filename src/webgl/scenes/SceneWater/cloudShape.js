export const cloudWave = /* glsl */`
  vec2 cloudSwell(vec2 p, float time, float seed) {
    float wave = sin(time * 0.68 + p.y * 3.4 + p.x * 1.8 + seed);
    float swell = cos(time * 0.49 - p.x * 3.7 + p.y * 1.4 - seed);
    return vec2(wave, swell);
  }
`;

export const cloudContour = /* glsl */`
  float blendCloudEdge(float a, float b, float softness) {
    float blend = max(softness - abs(a - b), 0.0) / softness;
    return min(a, b) - blend * blend * softness * 0.25;
  }

  float cloudLobe(vec2 p, vec4 lobe) {
    vec2 q = (p - lobe.xy) / lobe.zw;
    return (length(q) - 1.0) * min(lobe.z, lobe.w);
  }
`;

export const cloudPearl = /* glsl */`
  vec3 pearlCloud(float thickness, float crown, float height) {
    vec3 shade = mix(vec3(0.43, 0.51, 0.72), vec3(0.64, 0.64, 0.83), height);
    vec3 light = mix(vec3(0.76, 0.76, 0.88), vec3(0.99, 0.93, 0.91), height);
    float volume = 0.22 + 0.42 * thickness + 0.24 * crown + 0.12 * height;
    return mix(shade, light, volume);
  }
`;
