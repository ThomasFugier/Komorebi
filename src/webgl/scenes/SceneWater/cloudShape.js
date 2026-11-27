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
