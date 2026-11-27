const DAY = 86_400_000;
const RAD = Math.PI / 180;
const fallback = { latitude: 43.17, longitude: 5.61, timeZone: 'Europe/Paris' };

export function makeSolarLocation(coordinates = fallback) {
  const { latitude, longitude, timeZone } = coordinates;
  const options = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  };
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: timeZone || undefined });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', options);
  }

  function clockAt(instant) {
    const clock = {};
    for (const { type, value } of formatter.formatToParts(instant)) {
      if (type !== 'literal') clock[type] = Number(value);
    }
    return clock;
  }

  function previewAt(now, minutes) {
    const today = clockAt(now);
    const wallTime = Date.UTC(today.year, today.month - 1, today.day, 0, minutes);
    const projected = instant => {
      const p = clockAt(instant);
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    };
    const first = wallTime + (wallTime - projected(wallTime));
    const second = first + (wallTime - projected(first));
    if (projected(second) === wallTime) return second;
    // During the omitted hour on a spring clock change, move forward across the gap.
    return Math.max(first, second);
  }

  return { latitude, longitude, clockAt, previewAt };
}

export async function fetchSolarCoordinates() {
  if (window.location.protocol === 'file:') return null;
  try {
    const response = await fetch('/api/location', { signal: AbortSignal.timeout(3500) });
    if (!response.ok || response.status === 204) return null;
    const coordinates = await response.json();
    const { latitude, longitude } = coordinates;
    return Number.isFinite(latitude) && Math.abs(latitude) <= 90
      && Number.isFinite(longitude) && Math.abs(longitude) <= 180 ? coordinates : null;
  } catch {
    return null;
  }
}

export function solarPosition(instant, latitude, longitude) {
  // NOAA fractional-year approximation for the Sun's position, sampled in UTC.
  const date = new Date(instant);
  const year = date.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const gamma = 2 * Math.PI * (instant - start - DAY * 0.5) / (Date.UTC(year + 1, 0, 1) - start);
  const c1 = Math.cos(gamma), s1 = Math.sin(gamma);
  const c2 = Math.cos(2 * gamma), s2 = Math.sin(2 * gamma);
  const equation = 229.18 * (0.000075 + 0.001868 * c1 - 0.032077 * s1 - 0.014615 * c2 - 0.040849 * s2);
  const declination = 0.006918 - 0.399912 * c1 + 0.070257 * s1 - 0.006758 * c2 + 0.000907 * s2
    - 0.002697 * Math.cos(3 * gamma) + 0.001480 * Math.sin(3 * gamma);
  const utcMinutes = ((instant - start) % DAY) / 60_000;
  const hourAngle = ((utcMinutes + equation + 4 * longitude) / 4 - 180) * RAD;

  const lat = latitude * RAD;
  const sinLat = Math.sin(lat), cosLat = Math.cos(lat);
  const sinDec = Math.sin(declination), cosDec = Math.cos(declination);
  const horizontal = cosDec * Math.cos(hourAngle);
  const east = -cosDec * Math.sin(hourAngle);
  const north = cosLat * sinDec - sinLat * horizontal;
  const up = sinLat * sinDec + cosLat * horizontal;
  return { sun: [east, up, -north], altitude: Math.atan2(up, Math.hypot(east, north)) / RAD };
}
