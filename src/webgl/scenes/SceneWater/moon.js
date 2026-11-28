import { getMoonIllumination, getMoonPosition } from 'suncalc';

const RAD = Math.PI / 180;

function smooth(min, max, value) {
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  return t * t * (3 - 2 * t);
}

export function moonLightAt(instant, latitude, longitude) {
  const date = new Date(instant);
  const { altitude, azimuth, parallacticAngle } = getMoonPosition(date, latitude, longitude);
  const { fraction, angle } = getMoonIllumination(date);
  const horizontal = Math.cos(altitude * RAD);
  const limbAngle = (angle - parallacticAngle) * RAD;
  const visibility = smooth(0, 7, altitude) * (0.23 + 0.77 * smooth(2, 51, altitude));
  return {
    direction: [Math.sin(azimuth * RAD) * horizontal, Math.sin(altitude * RAD), -Math.cos(azimuth * RAD) * horizontal],
    limb: [-Math.sin(limbAngle), -Math.cos(limbAngle)],
    fraction,
    visibility,
    power: visibility * fraction ** 1.22,
  };
}
