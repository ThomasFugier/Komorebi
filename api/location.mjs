export default function handler(request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const lat = request.headers.get('x-vercel-ip-latitude')?.trim();
  const lon = request.headers.get('x-vercel-ip-longitude')?.trim();
  const latitude = Number(lat);
  const longitude = Number(lon);
  if (!lat || !lon || !(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) {
    return new Response(null, { status: 204, headers });
  }

  return Response.json({
    latitude: Math.round(latitude * 100) / 100,
    longitude: Math.round(longitude * 100) / 100,
    timeZone: request.headers.get('x-vercel-ip-timezone'),
  }, { headers });
}
