const MAX_LEAF_TILT = 0.50;
const LEAF_WIND_RESPONSE = 0.31;
export const LEAF_RAIN_DIP = 0.14;

export function leafTilt(pressure) {
  return Math.min(MAX_LEAF_TILT, pressure * LEAF_WIND_RESPONSE);
}

export const windBend = /* glsl */`
float leafTilt(float pressure) {
  return min(${MAX_LEAF_TILT}, pressure * ${LEAF_WIND_RESPONSE});
}

vec3 tiltWithWind(vec3 point, float angle) {
  vec3 hinge = vec3(windDirection.y, 0.0, -windDirection.x);
  float cosine = cos(angle);
  return point * cosine + cross(hinge, point) * sin(angle)
    + hinge * dot(hinge, point) * (1.0 - cosine);
}
`;
