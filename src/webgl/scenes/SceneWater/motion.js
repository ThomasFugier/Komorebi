// Advect soft reflections along the same lanes as watershed.current().
export const riverCurrent = /* glsl */`
float riverReflection(float lane, float z, float time) {
  float speed = 0.43 + 0.76 * max(0.0, 1.0 - lane * lane);
  vec2 flow = vec2(lane * 3.2, (z - time * speed) * 0.28);
  float glaze = noise(flow + vec2(3.6, 7.2));
  float body = noise(flow * vec2(1.38, 1.94) + vec2(glaze * 0.47, 1.1));
  return (glaze * 0.65 + body * 0.35 - 0.5) * (1.0 - smoothstep(0.68, 0.96, abs(lane)));
}
`;
