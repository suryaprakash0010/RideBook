import { latLngToCell, gridDisk, cellToBoundary, cellToLatLng } from 'h3-js';
import { config } from './config.js';

export function getH3Cell(lat, lng, resolution = config.routing.h3Resolution) {
  return latLngToCell(Number(lat), Number(lng), resolution);
}

export function getNeighborCells(h3Index, k = 1) {
  return gridDisk(h3Index, k);
}

export function getH3Polygon(h3Index) {
  return cellToBoundary(h3Index);
}

export function getH3Center(h3Index) {
  const [lat, lng] = cellToLatLng(h3Index);
  return { lat, lng };
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Queries OSRM public routing API for real road distance, ETA, and polyline.
 * Falls back cleanly to Haversine estimation if OSRM is unreachable or slow.
 */
export async function getOsrmRoute(fromLat, fromLng, toLat, toLng, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${config.routing.osrmBaseUrl}/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) throw new Error('OSRM returned no routes');

    const coordinates = (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]);
    return {
      source: 'osrm',
      distanceKm: Number((route.distance / 1000).toFixed(2)),
      durationSec: Math.round(route.duration),
      etaMin: Math.max(1, Math.round(route.duration / 60)),
      polyline: coordinates,
    };
  } catch (_err) {
    clearTimeout(timer);
    const straightKm = haversineKm(fromLat, fromLng, toLat, toLng);
    const roadKm = Number((straightKm * 1.28).toFixed(2));
    const avgSpeedKmh = 28;
    const durationSec = Math.max(60, Math.round((roadKm / avgSpeedKmh) * 3600));
    return {
      source: 'haversine-fallback',
      distanceKm: roadKm,
      durationSec,
      etaMin: Math.max(1, Math.round(durationSec / 60)),
      polyline: [
        [Number(fromLat), Number(fromLng)],
        [Number(toLat), Number(toLng)],
      ],
    };
  }
}
