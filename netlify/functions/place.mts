// Turns the rounded GPS position of an on-road stop into a city and state.
//
// Uses OpenStreetMap's Nominatim. Policy: https://operations.osmfoundation.org/policies/nominatim/
// (at most 1 request per second for the whole app, cached results, an identifying
// User-Agent, visible credit). Only rounded coordinates are sent, never driver details.
// To switch to another provider, change this file only: the app does not need an update.
export default async (req: Request) => {
  const params = new URL(req.url).searchParams
  const lat = parseFloat(params.get('lat') || '')
  const lon = parseFloat(params.get('lon') || '')
  if (!(lat > 18 && lat < 72 && lon > -180 && lon < -65)) {
    return new Response('Location is outside the United States', { status: 400 })
  }

  const query = new URLSearchParams({
    format: 'jsonv2',
    zoom: '10',
    addressdetails: '1',
    'accept-language': 'en',
    lat: lat.toFixed(3),
    lon: lon.toFixed(3),
  })
  let data: any
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${query}`, {
      headers: { 'User-Agent': 'FeederDailyLog/3.96 (city lookup for driver log stops)' },
      signal: AbortSignal.timeout(7000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    data = await res.json()
  } catch (err) {
    console.warn('City lookup failed:', err instanceof Error ? err.message : err)
    return new Response('City lookup unavailable', { status: 503 })
  }

  const a = data.address || {}
  const city = a.city || a.town || a.village || a.municipality || a.hamlet || a.county || ''
  const state = /^US-[A-Z]{2}$/.test(a['ISO3166-2-lvl4'] || '') ? a['ISO3166-2-lvl4'].slice(3) : ''
  if (!city || !state) return new Response('No city here', { status: 404 })

  return Response.json(
    { city: String(city).toUpperCase(), state },
    {
      headers: {
        // The same spot is asked for once, then answered from Netlify's cache for 30 days.
        'Netlify-CDN-Cache-Control': 'public, durable, max-age=2592000',
        'Netlify-Vary': 'query=lat|lon',
        'Cache-Control': 'private, max-age=0',
      },
    },
  )
}

export const config = {
  path: '/api/place',
  method: 'GET',
  rateLimit: { windowSize: 60, windowLimit: 20, aggregateBy: ['ip', 'domain'] },
}
